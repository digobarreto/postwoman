import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { Storage } from "./storage";
import { execute, resolveVariables } from "./http";
import { importPostman } from "./import";
import { obtainToken } from "./oauth";
import type { Attachment, Auth, RequestItem, State } from "./types";

const limit = 20 * 1024 * 1024;
async function body(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const bytes = Buffer.from(chunk);
    size += bytes.length;
    if (size > limit) throw new Error("Dados enviados excedem o limite de 20 MB.");
    chunks.push(bytes);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Dados inválidos.");
  return value as Record<string, unknown>;
}
function json(res: ServerResponse, status: number, data: unknown) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  res.end(JSON.stringify(data));
}
function validToken(actual: string | undefined, expected: string): boolean {
  const received = Buffer.from(actual || "");
  const wanted = Buffer.from(`Bearer ${expected}`);
  return received.length === wanted.length && timingSafeEqual(received, wanted);
}

export type AppOptions = {
  autoStopOnClose?: boolean;
  shutdownGraceMs?: number;
};

export function createApp(storage: Storage, token: string, assetsDirectory: string, openExternal: (url: string) => Promise<void>, options: AppOptions = {}) {
  const autoStopOnClose = options.autoStopOnClose === true;
  const shutdownGraceMs = options.shutdownGraceMs ?? 4000;
  const activeClients = new Set<string>();
  let shutdownTimer: NodeJS.Timeout | undefined;
  const clearShutdownTimer = () => {
    if (shutdownTimer !== undefined) {
      clearTimeout(shutdownTimer);
      shutdownTimer = undefined;
    }
  };
  let server: ReturnType<typeof createServer>;
  const triggerShutdown = () => {
    clearShutdownTimer();
    server.close();
    server.closeAllConnections?.();
  };
  const scheduleShutdownIfIdle = () => {
    if (!autoStopOnClose || activeClients.size > 0) return;
    clearShutdownTimer();
    shutdownTimer = setTimeout(() => {
      shutdownTimer = undefined;
      if (activeClients.size === 0) triggerShutdown();
    }, shutdownGraceMs);
  };
  const oauthContext = (state: State, collectionId: string) => ({
    globals: state.globals,
    collectionVariables: state.collections.find(c => c.id === collectionId)?.variables,
    activeEnvironmentId: state.activeEnvironmentId,
    environmentVariables: state.environments.find(e => e.id === state.activeEnvironmentId)?.variables,
    settings: state.settings
  });
  const tokenContext = (state: State, auth: Auth, collectionId: string) => {
    const context = oauthContext(state, collectionId);
    const variables = [...context.globals, ...(context.collectionVariables ?? []), ...(context.environmentVariables ?? [])];
    const resolve = (value: string) => resolveVariables(value, variables);
    const inputs = [context.activeEnvironmentId, auth.oauthFlow, auth.oauthClientAuthentication ?? "body", resolve(auth.tokenUrl), resolve(auth.clientId), resolve(auth.clientSecret), resolve(auth.scope)];
    if (auth.oauthFlow === "password") inputs.push(resolve(auth.username), resolve(auth.password));
    if (auth.oauthFlow === "authorization_code") inputs.push(resolve(auth.authorizationUrl));
    return createHmac("sha256", token).update(JSON.stringify(inputs)).digest("hex");
  };
  const saveOAuthToken = async (state: State, auth: Auth, collectionId: string, requestId?: string, sendRequest?: RequestItem): Promise<State> => {
    const result = await obtainToken(auth, collectionId, state, openExternal);
    const current = storage.read();
    const latestAuth = requestId ? current.requests.find(r => r.id === requestId)?.auth : current.collections.find(c => c.id === collectionId)?.auth;
    if (!latestAuth || latestAuth.type !== "oauth2" || JSON.stringify(latestAuth) !== JSON.stringify(auth) || JSON.stringify(oauthContext(current, collectionId)) !== JSON.stringify(oauthContext(state, collectionId)) || (sendRequest && JSON.stringify(current.requests.find(r => r.id === sendRequest.id)) !== JSON.stringify(sendRequest))) {
      throw new Error("A requisição, a autenticação ou as variáveis foram alteradas durante a obtenção do token. Tente novamente.");
    }
    latestAuth.token = result.token;
    latestAuth.oauthExpiresAt = result.expiresAt;
    latestAuth.oauthTokenContext = tokenContext(current, auth, collectionId);
    storage.save(current);
    return current;
  };
  server = createServer(async (req, res) => {
    try {
      const address = server.address();
      if (!address || typeof address === "string") { json(res, 503, { error: "Servidor indisponível." }); return; }
      const host = `127.0.0.1:${address.port}`;
      if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== `http://${host}`)) {
        json(res, 403, { error: "Origem não permitida." }); return;
      }
      const pathname = new URL(req.url || "/", `http://${host}`).pathname;
      if (pathname.startsWith("/api/")) {
        if (!validToken(req.headers.authorization, token)) { json(res, 401, { error: "Sessão inválida. Abra o endereço exibido no terminal." }); return; }
        if (req.method === "GET" && pathname === "/api/health") { json(res, 200, { app: "Postwoman" }); return; }
        if (req.method === "GET" && pathname === "/api/state") { json(res, 200, storage.read()); return; }
        if (req.method === "POST" && pathname === "/api/shutdown") {
          res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", Connection: "close" });
          res.end(JSON.stringify({ ok: true }));
          setImmediate(triggerShutdown);
          return;
        }
        if (req.method !== "POST" || !req.headers["content-type"]?.startsWith("application/json")) { json(res, 405, { error: "Método ou tipo de dados inválido." }); return; }
        const data = object(await body(req));
        if (pathname === "/api/client/connect" || pathname === "/api/client/disconnect") {
          if (typeof data.clientId !== "string" || data.clientId.length === 0 || data.clientId.length > 128) throw new Error("Identificador de cliente inválido.");
          if (pathname === "/api/client/connect") {
            activeClients.add(data.clientId);
            clearShutdownTimer();
          } else {
            activeClients.delete(data.clientId);
            if (activeClients.size === 0) scheduleShutdownIfIdle();
          }
          json(res, 200, { ok: true, clients: activeClients.size });
          return;
        }
        if (pathname === "/api/state") {
          const state = object(data.state);
          if (!["collections", "requests", "globals", "environments", "history"].every(key => Array.isArray(state[key])) || typeof state.activeEnvironmentId !== "string") throw new Error("Estado inválido.");
          storage.save(state as State); json(res, 200, { ok: true }); return;
        }
        if (pathname === "/api/import") {
          if (typeof data.content !== "string") throw new Error("Arquivo de importação inválido.");
          const result = importPostman(storage.read(), data.content, data.collectionOnly === true);
          storage.save(result.state); json(res, 200, result); return;
        }
        if (pathname === "/api/send" || pathname === "/api/oauth") {
          if (typeof data.id !== "string") throw new Error("Requisição inválida.");
          let state = storage.read();
          if (pathname === "/api/oauth" && data.scope === "collection") {
            const collection = state.collections.find(c => c.id === data.id);
            if (!collection?.auth || collection.auth.type !== "oauth2") throw new Error("Configuração OAuth da collection não encontrada.");
            json(res, 200, await saveOAuthToken(state, collection.auth, collection.id)); return;
          }
          let item = state.requests.find(r => r.id === data.id);
          if (!item) throw new Error("Requisição não encontrada.");
          if (pathname === "/api/oauth") {
            if (item.auth.type !== "oauth2") throw new Error("Configuração OAuth não encontrada.");
            json(res, 200, await saveOAuthToken(state, { ...item.auth, type: item.auth.type }, item.collectionId, item.id)); return;
          }
          const started = Date.now();
          let response;
          try {
            const files = object(data.attachments || {});
            for (const value of Object.values(files)) {
              const file = object(value);
              if (typeof file.name !== "string" || typeof file.data !== "string") throw new Error("Arquivo de form-data inválido.");
            }
            const inherited = item.auth.type === "inherit";
            const collectionId = item.collectionId;
            const oauth = inherited ? state.collections.find(c => c.id === collectionId)?.auth : item.auth;
            if (oauth?.type === "oauth2" && (oauth.oauthAutoToken ?? (oauth.oauthFlow !== "authorization_code"))) {
              const context = oauthContext(state, item.collectionId);
              const variables = [...context.globals, ...(context.collectionVariables ?? []), ...(context.environmentVariables ?? [])];
              const tokenValue = resolveVariables(oauth.token, variables);
              const contextChanged = oauth.oauthTokenContext !== undefined && oauth.oauthTokenContext !== tokenContext(state, { ...oauth, type: "oauth2" }, item.collectionId);
              if (!tokenValue || contextChanged || (oauth.oauthExpiresAt !== undefined && Date.now() >= oauth.oauthExpiresAt)) {
                state = await saveOAuthToken(state, { ...oauth, type: "oauth2" }, item.collectionId, inherited ? undefined : item.id, item);
                const latest = state.requests.find(r => r.id === data.id);
                if (!latest) throw new Error("A requisição foi removida durante a obtenção do token. Tente novamente.");
                item = latest;
              }
            }
            response = await execute(item, state, files as Record<string, Attachment>);
          } catch (error) {
            const current = storage.read();
            current.history.unshift({ id: randomUUID(), requestName: item.name, method: item.method, at: new Date().toISOString(), duration: Date.now() - started, status: "Erro" });
            storage.save(current);
            throw error;
          }
          const current = storage.read();
          current.history.unshift({ id: randomUUID(), requestName: item.name, method: item.method, at: new Date().toISOString(), duration: response.duration, status: String(response.status) });
          storage.save(current); json(res, 200, response); return;
        }
        json(res, 404, { error: "Operação desconhecida." }); return;
      }
      if (req.method !== "GET") { json(res, 405, { error: "Método não permitido." }); return; }
      let filename: string;
      if (pathname === "/") {
        clearShutdownTimer();
        filename = path.join(assetsDirectory, "index.html");
      }
      else if (/^\/assets\/[a-zA-Z0-9_.-]+\.(js|css)$/.test(pathname)) filename = path.join(assetsDirectory, pathname.slice(1));
      else if (["/manifest.webmanifest", "/sw.js", "/offline.html", "/icon-192.png", "/icon-512.png", "/icon.ico"].includes(pathname)) filename = path.join(assetsDirectory, pathname.slice(1));
      else if (pathname === "/favicon.ico") filename = path.join(assetsDirectory, "icon.ico");
      else { json(res, 404, { error: "Página não encontrada." }); return; }
      const content = await fs.readFile(filename);
      const contentType = filename.endsWith(".js") ? "text/javascript; charset=utf-8" : filename.endsWith(".css") ? "text/css; charset=utf-8" : filename.endsWith(".webmanifest") ? "application/manifest+json; charset=utf-8" : filename.endsWith(".png") ? "image/png" : filename.endsWith(".ico") ? "image/x-icon" : filename.endsWith(".svg") ? "image/svg+xml" : "text/html; charset=utf-8";
      res.writeHead(200, { "Content-Type": contentType, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" });
      res.end(content);
    } catch (error) {
      json(res, 400, { error: error instanceof Error ? error.message : "Falha inesperada." });
    }
  });
  server.on("close", clearShutdownTimer);
  return server;
}
