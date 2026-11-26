import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { Auth, State } from "./types";
import { fetchWithTls, resolveVariables } from "./http";

function endpoint(value: string): URL {
  const url = new URL(value);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))) {
    throw new Error("Endpoints OAuth devem usar HTTPS, exceto em localhost.");
  }
  return url;
}

export async function obtainToken(auth: Auth, collectionId: string, state: State, openExternal: (url: string) => Promise<void>): Promise<{ token: string; expiresAt?: number }> {
  const variables = [...state.globals, ...(state.collections.find(c => c.id === collectionId)?.variables ?? []), ...(state.environments.find(e => e.id === state.activeEnvironmentId)?.variables ?? [])];
  const resolve = (s: string) => resolveVariables(s, variables);
  const tokenUrl = endpoint(resolve(auth.tokenUrl));
  const clientId = resolve(auth.clientId);
  const scope = resolve(auth.scope);
  const params = new URLSearchParams({ grant_type: auth.oauthFlow });
  const headers = new Headers({ "content-type": "application/x-www-form-urlencoded" });
  const clientSecret = resolve(auth.clientSecret);
  if (auth.oauthClientAuthentication === "header") {
    const encode = (value: string) => new URLSearchParams([["", value]]).toString().slice(1);
    headers.set("authorization", `Basic ${Buffer.from(`${encode(clientId)}:${encode(clientSecret)}`).toString("base64")}`);
  } else {
    params.set("client_id", clientId);
    if (clientSecret) params.set("client_secret", clientSecret);
  }
  if (scope) params.set("scope", scope);
  if (auth.oauthFlow === "password") {
    const username = resolve(auth.username);
    const password = resolve(auth.password);
    if (!username || !password) throw new Error("Informe usuário e senha para obter o token OAuth.");
    params.set("username", username);
    params.set("password", password);
  }
  if (auth.oauthFlow === "authorization_code") {
    const authorizationUrl = endpoint(resolve(auth.authorizationUrl));
    const verifier = randomBytes(32).toString("base64url");
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const nonce = randomBytes(32).toString("base64url");
    const server = createServer();
    const code = await new Promise<{ code: string; redirect: string }>((resolveCode, reject) => {
      const timer = setTimeout(() => finish(new Error("Tempo de autorização OAuth esgotado.")), 120000);
      function finish(error?: Error, value?: { code: string; redirect: string }) {
        clearTimeout(timer);
        server.close();
        if (error) reject(error); else if (value) resolveCode(value);
      }
      server.on("error", error => finish(error));
      server.on("request", (req, res) => {
        const callback = new URL(req.url || "/", "http://127.0.0.1");
        if (callback.pathname !== "/callback") { res.writeHead(404).end(); return; }
        if (callback.searchParams.get("state") !== nonce) { res.writeHead(400).end("Estado inválido."); return; }
        const error = callback.searchParams.get("error");
        const value = callback.searchParams.get("code");
        if (error || !value) { res.writeHead(400).end("Autorização não concluída."); finish(new Error(`Autorização OAuth não concluída: ${error || "código ausente"}`)); return; }
        res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" }).end("Autorização concluída. Você pode fechar esta página.");
        const address = server.address();
        if (!address || typeof address === "string") { finish(new Error("Callback OAuth indisponível.")); return; }
        finish(undefined, { code: value, redirect: `http://127.0.0.1:${address.port}/callback` });
      });
      server.listen(0, "127.0.0.1", () => {
        const address = server.address();
        if (!address || typeof address === "string") { finish(new Error("Callback OAuth indisponível.")); return; }
        const redirect = `http://127.0.0.1:${address.port}/callback`;
        authorizationUrl.searchParams.set("response_type", "code");
        authorizationUrl.searchParams.set("client_id", clientId);
        authorizationUrl.searchParams.set("redirect_uri", redirect);
        authorizationUrl.searchParams.set("state", nonce);
        authorizationUrl.searchParams.set("code_challenge", challenge);
        authorizationUrl.searchParams.set("code_challenge_method", "S256");
        if (scope) authorizationUrl.searchParams.set("scope", scope);
        void openExternal(authorizationUrl.toString()).catch(error => finish(error));
      });
    });
    params.set("code", code.code);
    params.set("redirect_uri", code.redirect);
    params.set("code_verifier", verifier);
  }
  const response = await fetchWithTls(tokenUrl, { method: "POST", headers, body: params, redirect: "error", signal: AbortSignal.timeout(30000) }, state);
  if (response.status === 401) throw new Error("Endpoint OAuth retornou HTTP 401. Confira usuário, senha, Client ID, Client secret e a autenticação do cliente (Basic no cabeçalho ou no corpo), além das variáveis e do ambiente ativo.");
  if (!response.ok) throw new Error(`Endpoint OAuth retornou HTTP ${response.status}.`);
  const data = await response.json() as { access_token?: unknown; expires_in?: unknown };
  if (typeof data.access_token !== "string" || !data.access_token) throw new Error("Resposta OAuth sem access_token.");
  if (data.expires_in === undefined) return { token: data.access_token };
  const seconds = typeof data.expires_in === "number" || (typeof data.expires_in === "string" && data.expires_in.trim()) ? Number(data.expires_in) : NaN;
  const expiresAt = Date.now() + seconds * 1000;
  if (!Number.isFinite(seconds) || seconds < 0 || !Number.isSafeInteger(Math.floor(expiresAt))) throw new Error("Resposta OAuth com expires_in inválido.");
  return { token: data.access_token, expiresAt };
}
