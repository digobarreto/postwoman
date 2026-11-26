import type { Attachment, RequestItem, ResponseData, State, Variable } from "./types";
import { resolveAuth } from "./auth";
import { Agent } from "undici";

const insecureTlsAgent = new Agent({ connect: { rejectUnauthorized: false } });

function connectionError(error: unknown): Error {
  const causes: unknown[] = [error];
  const codes: string[] = [];
  for (let i = 0; i < causes.length && i < 10; i++) {
    const cause = causes[i];
    if (!cause || typeof cause !== "object") continue;
    if ("code" in cause && typeof cause.code === "string" && /^[A-Z0-9_]+$/.test(cause.code)) codes.push(cause.code);
    if ("cause" in cause) causes.push(cause.cause);
    if ("errors" in cause && Array.isArray(cause.errors)) causes.push(...cause.errors);
  }
  const code = codes[0];
  if (codes.some(value => /CERT|SELF_SIGNED|UNABLE_TO_VERIFY_LEAF_SIGNATURE|UNABLE_TO_GET_ISSUER/.test(value))) {
    return new Error(`Falha na validação do certificado TLS${code ? ` (${code})` : ""}. Confira o endereço e o certificado do servidor. Em Configurações gerais, é possível desativar a verificação para todas as chamadas, com risco de interceptação.`, { cause: error });
  }
  if (error instanceof Error && error.name === "TimeoutError" || codes.includes("UND_ERR_CONNECT_TIMEOUT") || codes.includes("ETIMEDOUT")) return new Error("Tempo limite de conexão esgotado.", { cause: error });
  if (codes.includes("ENOTFOUND") || codes.includes("EAI_AGAIN")) return new Error("Não foi possível localizar o servidor. Confira o endereço e a rede.", { cause: error });
  if (codes.includes("ECONNREFUSED")) return new Error("Conexão recusada. Confira se o servidor e a porta estão disponíveis.", { cause: error });
  return new Error(`Não foi possível conectar ao servidor${code ? ` (${code})` : ""}. Confira a rede e o endereço.`, { cause: error });
}

export async function fetchWithTls(url: URL, init: RequestInit, state: State): Promise<Response> {
  const options: RequestInit & { dispatcher?: Agent } = { ...init };
  if (state.settings?.skipTlsVerification === true && url.protocol === "https:") options.dispatcher = insecureTlsAgent;
  try {
    return await fetch(url, options);
  } catch (error) {
    throw connectionError(error);
  }
}

export function resolveVariables(text: string, variables: Variable[]): string {
  const values = new Map(variables.filter(v => v.enabled).map(v => [v.key, v.value]));
  return text.replace(/\{\{([^{}]+)\}\}/g, (_match, key: string) => {
    if (!values.has(key)) throw new Error(`Variável não encontrada: ${key}`);
    return values.get(key)!;
  });
}

export async function execute(item: RequestItem, state: State, attachments: Record<string, Attachment> = {}): Promise<ResponseData> {
  const collection = state.collections.find(c => c.id === item.collectionId);
  const environment = state.environments.find(e => e.id === state.activeEnvironmentId);
  const auth = resolveAuth(item, state);
  if (auth.type === "unsupported") throw new Error(`Autenticação não suportada: ${auth.unsupportedType || "desconhecida"}. Configure outra autenticação antes de enviar.`);
  const variables = [...state.globals, ...(collection?.variables ?? []), ...(environment?.variables ?? [])];
  const resolve = (s: string) => resolveVariables(s, variables);
  let url = new URL(resolve(item.url));
  if (!["http:", "https:"].includes(url.protocol)) throw new Error("Somente URLs HTTP e HTTPS são aceitas.");
  for (const p of item.params) if (p.enabled && p.key) url.searchParams.append(resolve(p.key), resolve(p.value));
  const headers = new Headers();
  for (const h of item.headers) if (h.enabled && h.key) headers.append(resolve(h.key), resolve(h.value));
  if (auth.type === "basic") headers.set("Authorization", `Basic ${Buffer.from(`${resolve(auth.username)}:${resolve(auth.password)}`).toString("base64")}`);
  if (auth.type === "bearer" || auth.type === "oauth2") {
    const token = resolve(auth.token);
    if (auth.type === "oauth2" && !token) throw new Error("Token OAuth ausente. Clique em Obter token na autorização configurada antes de enviar.");
    headers.set("Authorization", `Bearer ${token}`);
  }
  if (auth.type === "apikey") {
    if (auth.location === "query") url.searchParams.set(resolve(auth.key), resolve(auth.value));
    else headers.set(resolve(auth.key), resolve(auth.value));
  }
  let body: string | FormData | undefined;
  if (item.bodyType === "formdata") {
    const form = new FormData();
    for (const field of item.form) {
      if (!field.enabled || !field.key) continue;
      if (field.file) {
        const attachment = attachments[field.id];
        if (!attachment || !attachment.name || typeof attachment.data !== "string") throw new Error(`Selecione novamente o arquivo de form-data: ${field.key}`);
        const data = Buffer.from(attachment.data, "base64");
        if (data.length > 10 * 1024 * 1024) throw new Error("Arquivo excede o limite de 10 MB.");
        form.append(resolve(field.key), new Blob([data]), attachment.name);
      } else form.append(resolve(field.key), resolve(field.value));
    }
    if (headers.has("content-type")) throw new Error("Remova o Content-Type para gerar o boundary do form-data automaticamente.");
    body = form;
  } else if (item.bodyType === "urlencoded") {
    body = new URLSearchParams(item.form.filter(f => f.enabled && f.key).map(f => [resolve(f.key), resolve(f.value)])).toString();
    if (!headers.has("content-type")) headers.set("Content-Type", "application/x-www-form-urlencoded");
  } else if (item.bodyType !== "none") {
    body = resolve(item.body);
    if (item.bodyType === "json") {
      JSON.parse(body);
      if (!headers.has("content-type")) headers.set("Content-Type", "application/json");
    }
  }
  const start = Date.now();
  let method = item.method;
  const signal = AbortSignal.timeout(30000);
  for (let redirects = 0; redirects <= 10; redirects++) {
    const response = await fetchWithTls(url, { method, headers, body, redirect: "manual", signal }, state);
    const location = response.headers.get("location");
    if ([301, 302, 303, 307, 308].includes(response.status) && location) {
      if (redirects === 10) throw new Error("Limite de 10 redirecionamentos excedido.");
      const next = new URL(location, url);
      if (!["http:", "https:"].includes(next.protocol)) throw new Error("Redirecionamento para protocolo não permitido.");
      if (url.protocol === "https:" && next.protocol !== "https:") throw new Error("Redirecionamento de HTTPS para HTTP bloqueado.");
      if (next.origin !== url.origin) {
        if (body && !([301, 302].includes(response.status) && method === "POST") && response.status !== 303) throw new Error("Redirecionamento entre origens com body bloqueado.");
        for (const name of Array.from(headers.keys())) headers.delete(name);
        if (auth.type === "apikey" && auth.location === "query") next.searchParams.delete(resolve(auth.key));
      }
      if (response.status === 303 && method !== "HEAD" || ([301, 302].includes(response.status) && method === "POST")) {
        method = "GET"; body = undefined; headers.delete("content-type");
      }
      await response.body?.cancel();
      url = next;
      continue;
    }
    const reader = response.body?.getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;
    if (reader) {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        length += value.length;
        if (length > 10 * 1024 * 1024) { await reader.cancel(); throw new Error("Resposta excede o limite de 10 MB."); }
        chunks.push(value);
      }
    }
    return { status: response.status, statusText: response.statusText, headers: Array.from(response.headers.entries()), body: Buffer.concat(chunks).toString("utf8"), duration: Date.now() - start };
  }
  throw new Error("Não foi possível concluir o redirecionamento.");
}
