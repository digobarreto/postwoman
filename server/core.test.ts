import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createServer, type Server } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { AddressInfo } from "node:net";
import type { RequestItem, State } from "./types";
import { execute, resolveVariables } from "./http";
import { importPostman } from "./import";
import { newAuth } from "./auth";

const oauthMock = vi.hoisted(() => ({ challenge: "" }));
const openExternal = vi.fn(async (url: string) => {
  const authorization = new URL(url);
  oauthMock.challenge = authorization.searchParams.get("code_challenge")!;
  const callback = new URL(authorization.searchParams.get("redirect_uri")!);
  callback.searchParams.set("state", authorization.searchParams.get("state")!);
  callback.searchParams.set("code", "test-code");
  await fetch(callback);
});

import { obtainToken } from "./oauth";

const state = (): State => ({ collections: [{ id: "c", name: "C", variables: [], folders: [] }], requests: [], globals: [], environments: [], activeEnvironmentId: "", history: [] });
const request = (url: string): RequestItem => ({
  id: "r", name: "R", collectionId: "c", folder: "", method: "POST", url, headers: [], params: [], bodyType: "none", body: "", form: [],
  auth: { type: "none", username: "", password: "", token: "", key: "", value: "", location: "header", oauthFlow: "client_credentials", authorizationUrl: "", tokenUrl: "", clientId: "", clientSecret: "", scope: "" }
});
let server: Server;
let origin: string;
let other: Server;
let otherOrigin: string;
let receivedAuth: string | undefined;
let tokenRequest: { authorization: string | undefined; params: URLSearchParams };

beforeAll(async () => {
  other = createServer((req, res) => { receivedAuth = req.headers.authorization; res.end("redirected"); });
  await new Promise<void>(resolve => other.listen(0, "127.0.0.1", resolve));
  otherOrigin = `http://127.0.0.1:${(other.address() as AddressInfo).port}`;
  server = createServer((req, res) => {
    if (req.url === "/redirect") { res.writeHead(302, { location: `${otherOrigin}/destination` }).end(); return; }
    if (req.url === "/token" || req.url === "/token-expiring" || req.url === "/token-invalid-expiry") {
      let data = "";
      req.on("data", chunk => { data += chunk; });
      req.on("end", () => {
        const params = new URLSearchParams(data);
        tokenRequest = { authorization: req.headers.authorization, params };
        if (params.get("grant_type") === "authorization_code" && (!params.get("code_verifier") || createHash("sha256").update(params.get("code_verifier")!).digest("base64url") !== oauthMock.challenge || params.get("code") !== "test-code")) { res.writeHead(400).end(); return; }
        const expires = req.url === "/token-expiring" ? { expires_in: "60" } : req.url === "/token-invalid-expiry" ? { expires_in: "invalid" } : {};
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ access_token: "oauth-token", ...expires }));
      });
      return;
    }
    let data = "";
    req.on("data", chunk => { data += chunk; });
    req.on("end", () => res.end(JSON.stringify({ url: req.url, body: data, authorization: req.headers.authorization, contentType: req.headers["content-type"] })));
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await Promise.all([new Promise<void>(resolve => server.close(() => resolve())), new Promise<void>(resolve => other.close(() => resolve()))]);
});

describe("HTTP e variáveis", () => {
  it("aplica precedência e rejeita variável ausente", () => {
    const variable = (value: string) => ({ id: value, key: "x", value, secret: false, enabled: true });
    expect(resolveVariables("{{x}}", [variable("global"), variable("coleção"), variable("ambiente")])).toBe("ambiente");
    expect(() => resolveVariables("{{ausente}}", [])).toThrow("Variável não encontrada");
  });
  it("envia formulário, headers e autenticação resolvidos", async () => {
    const s = state();
    s.globals.push({ id: "v", key: "valor", value: "olá mundo", secret: false, enabled: true });
    const r = request(`${origin}/echo`);
    r.bodyType = "urlencoded"; r.form = [{ id: "f", key: "q", value: "{{valor}}", enabled: true }];
    r.auth.type = "bearer"; r.auth.token = "token";
    const result = await execute(r, s);
    const data = JSON.parse(result.body);
    expect(data.body).toBe("q=ol%C3%A1+mundo");
    expect(data.authorization).toBe("Bearer token");
  });
  it("não encaminha credenciais em redirecionamento entre origens", async () => {
    const r = request(`${origin}/redirect`);
    r.auth.type = "bearer"; r.auth.token = "segredo";
    expect((await execute(r, state())).body).toBe("redirected");
    expect(receivedAuth).toBeUndefined();
  });
  it("falha quando uma variável usada no body não existe", async () => {
    const r = request(`${origin}/echo`);
    r.bodyType = "text";
    r.body = "{{nao-existe}}";
    await expect(execute(r, state())).rejects.toThrow("Variável não encontrada");
  });
  it("permite anexar arquivos vazios selecionados no navegador", async () => {
    const r = request(`${origin}/echo`);
    r.bodyType = "formdata";
    r.form = [{ id: "arquivo", key: "upload", value: "vazio.txt", file: true, enabled: true }];
    const result = await execute(r, state(), { arquivo: { name: "vazio.txt", data: "" } });
    expect(JSON.parse(result.body).body).toContain('filename="vazio.txt"');
    await expect(execute(r, state())).rejects.toThrow("Selecione novamente");
  });
  it("usa a autenticação herdada, respeita substituições e não altera requisições antigas", async () => {
    const s = state();
    s.collections[0].auth = { ...newAuth(), type: "basic", username: "{{user}}", password: "{{pass}}" };
    s.collections[0].variables = [{ id: "u", key: "user", value: "local-user", enabled: true, secret: false }, { id: "p", key: "pass", value: "local-pass", enabled: true, secret: true }];
    const r = request(`${origin}/echo`);
    r.auth.type = "inherit";
    expect(JSON.parse((await execute(r, s)).body).authorization).toBe(`Basic ${Buffer.from("local-user:local-pass").toString("base64")}`);
    r.auth.type = "bearer"; r.auth.token = "own-token";
    expect(JSON.parse((await execute(r, s)).body).authorization).toBe("Bearer own-token");
    r.auth.type = "none";
    expect(JSON.parse((await execute(r, s)).body).authorization).toBeUndefined();
    r.auth.type = "inherit"; s.collections[0].auth = { ...newAuth(), type: "unsupported", unsupportedType: "digest" };
    await expect(execute(r, s)).rejects.toThrow("Autenticação não suportada");
  });
  it("aplica a configuração TLS global às chamadas, redirecionamentos e token OAuth", async () => {
    const options = { key: fs.readFileSync(path.resolve("server", "test-fixtures", "localhost-test-key.pem")), cert: fs.readFileSync(path.resolve("server", "test-fixtures", "localhost-test-cert.pem")) };
    const destination = createHttpsServer(options, (req, res) => res.end(JSON.stringify({ authorization: req.headers.authorization })));
    await new Promise<void>(resolve => destination.listen(0, "127.0.0.1", resolve));
    const destinationPort = (destination.address() as AddressInfo).port;
    const secure = createHttpsServer(options, (req, res) => {
      if (req.url === "/same") { res.writeHead(302, { location: "/echo" }).end(); return; }
      if (req.url === "/other") { res.writeHead(302, { location: `https://127.0.0.1:${destinationPort}/` }).end(); return; }
      if (req.url === "/token") { req.resume(); req.on("end", () => res.end(JSON.stringify({ access_token: "test-token" }))); return; }
      res.end(JSON.stringify({ authorization: req.headers.authorization }));
    });
    await new Promise<void>(resolve => secure.listen(0, "127.0.0.1", resolve));
    try {
      const base = `https://127.0.0.1:${(secure.address() as AddressInfo).port}`;
      const s = state();
      s.collections[0].auth = { ...newAuth(), type: "basic", username: "test-user", password: "test-password" };
      const r = request(`${base}/same`);
      r.method = "GET"; r.auth.type = "inherit"; r.skipTlsVerification = true;
      await expect(execute(r, s)).rejects.toThrow("Falha na validação do certificado TLS");
      const oauth = { ...newAuth(), type: "oauth2" as const, tokenUrl: `${base}/token` };
      await expect(obtainToken(oauth, "c", s, openExternal)).rejects.toThrow("Falha na validação do certificado TLS");
      s.settings = { skipTlsVerification: true };
      expect(JSON.parse((await execute(r, s)).body).authorization).toBe(`Basic ${Buffer.from("test-user:test-password").toString("base64")}`);
      expect(await obtainToken(oauth, "c", s, openExternal)).toEqual({ token: "test-token" });
      r.url = `${base}/other`;
      expect(JSON.parse((await execute(r, s)).body).authorization).toBeUndefined();
      const another = request(`https://127.0.0.1:${destinationPort}/`);
      another.method = "GET";
      expect((await execute(another, s)).status).toBe(200);
      s.settings.skipTlsVerification = false;
      r.url = `${base}/echo`;
      await expect(execute(r, s)).rejects.toThrow("Falha na validação do certificado TLS");
    } finally {
      await Promise.all([new Promise<void>(resolve => secure.close(() => resolve())), new Promise<void>(resolve => destination.close(() => resolve()))]);
    }
  });
});

describe("importação", () => {
  it("cria cópias e informa scripts e recursos não suportados", () => {
    const s = state();
    const file = JSON.stringify({ info: { name: "Importada", schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json" }, event: [{}], item: [{ name: "Pasta", item: [{ name: "Chamada", request: { method: "POST", url: { raw: "https://example.com" }, body: { mode: "formdata", formdata: [{ key: "arquivo", type: "file", src: "local.txt" }] } } }] }] });
    const first = importPostman(s, file);
    const second = importPostman(first.state, file);
    expect(s.collections).toHaveLength(1);
    expect(second.state.collections).toHaveLength(3);
    expect(first.state.requests[0].folder).toBe("Pasta");
    expect(first.state.collections[1].folders).toEqual(["Pasta"]);
    expect(first.state.requests[0].form[0].enabled).toBe(false);
    expect(first.warnings.join(" ")).toMatch(/Scripts.*Arquivo/);
  });
  it("importa ambiente secreto e rejeita formato inválido", () => {
    const imported = importPostman(state(), JSON.stringify({ _postman_variable_scope: "environment", name: "E", values: [{ key: "token", value: "abc", type: "secret" }] }));
    expect(imported.state.environments[0].variables[0].secret).toBe(true);
    expect(() => importPostman(state(), "{}")).toThrow();
  });
  it("importa autenticação da collection e preserva as prioridades de pasta e requisição", () => {
    const basic = (username: string, password: string) => ({ type: "basic", basic: [{ key: "username", value: username }, { key: "password", value: password }] });
    const req = (name: string, auth?: unknown) => ({ name, request: { url: "https://example.com", ...(auth ? { auth } : {}) } });
    const file = JSON.stringify({
      info: { name: "Credenciais", schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json" },
      auth: basic("collection-user", "collection-password"),
      item: [
        req("Herdada"), req("Sem auth", { type: "noauth" }), req("Própria", { type: "bearer", bearer: [{ key: "token", value: "request-token" }] }),
        { name: "Pasta", auth: basic("folder-user", "folder-password"), item: [req("Pasta herdada"), req("Pasta sem auth", { type: "noauth" }), { name: "Subpasta", auth: { type: "inherit" }, item: [req("Subpasta herdada")] }] },
        { name: "Não suportada", auth: { type: "digest" }, item: [req("Bloqueada")] }
      ]
    });
    const result = importPostman(state(), file);
    expect(result.state.collections[1].auth).toMatchObject({ type: "basic", username: "collection-user", password: "collection-password" });
    expect(result.state.requests.map(r => [r.name, r.auth.type])).toEqual([["Herdada", "inherit"], ["Sem auth", "none"], ["Própria", "bearer"], ["Pasta herdada", "basic"], ["Pasta sem auth", "none"], ["Subpasta herdada", "basic"], ["Bloqueada", "unsupported"]]);
    expect(result.state.requests[3].auth).toMatchObject({ username: "folder-user", password: "folder-password" });
    expect(result.state.requests[5].auth).toMatchObject({ username: "folder-user", password: "folder-password" });
    expect(result.warnings.join(" ")).toMatch(/pasta.*copiada/i);
    expect(result.warnings.join(" ")).toMatch(/não suportada.*digest/i);
  });
  it("importa OAuth de senha da collection com variáveis e bloqueia configurações não suportadas", () => {
    const oauth = (extra: { key: string; value: unknown }[] = []) => ({ type: "oauth2", oauth2: [
      { key: "grant_type", value: "password_credentials" }, { key: "client_authentication", value: "header" },
      { key: "addTokenTo", value: "header" }, { key: "accessTokenUrl", value: "{{sso}}/token" },
      { key: "clientId", value: "client" }, { key: "clientSecret", value: "{{secret}}" },
      { key: "username", value: "{{user}}" }, { key: "password", value: "{{pass}}" },
      { key: "tokenRequestParams", value: [] }, ...extra
    ] });
    const file = (auth: unknown) => JSON.stringify({
      info: { name: "OAuth", schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json" },
      auth, variable: ["sso", "user", "secret", "pass"].map(key => ({ key, value: key })),
      item: [{ name: "R", request: { url: "https://example.com" } }]
    });
    const result = importPostman(state(), file(oauth()));
    expect(result.state.collections[1].auth).toMatchObject({ type: "oauth2", oauthFlow: "password", oauthClientAuthentication: "header", tokenUrl: "{{sso}}/token", username: "{{user}}", password: "{{pass}}", clientSecret: "{{secret}}" });
    expect(result.state.collections[1].variables.map(v => [v.key, v.secret])).toEqual([["sso", false], ["user", false], ["secret", true], ["pass", true]]);
    expect(result.state.requests[0].auth.type).toBe("inherit");
    expect(result.warnings).not.toContainEqual(expect.stringMatching(/OAuth.*não suportad/i));
    for (const extra of [[{ key: "grant_type", value: "implicit" }], [{ key: "addTokenTo", value: "queryParams" }], [{ key: "tokenRequestParams", value: [{ key: "audience", value: "api" }] }]]) {
      const unsupported = importPostman(state(), file(oauth(extra)));
      expect(unsupported.state.collections[1].auth?.type).toBe("unsupported");
      expect(unsupported.warnings.join(" ")).toMatch(/OAuth 2.0 não suportada/);
    }
  });
  it("importa Client Credentials e Authorization Code com PKCE nos escopos de pasta e requisição", () => {
    const oauth = (grant: string) => ({ type: "oauth2", oauth2: [
      { key: "grant_type", value: grant }, { key: "client_authentication", value: "body" },
      { key: "accessTokenUrl", value: "https://example.com/token" }, { key: "authUrl", value: "https://example.com/auth" },
      { key: "accessToken", value: "saved-token" }
    ] });
    const content = JSON.stringify({
      info: { schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json" },
      item: [{ name: "Pasta", auth: oauth("client_credentials"), item: [
        { name: "Herdada", request: { url: "https://example.com" } },
        { name: "Própria", request: { url: "https://example.com", auth: oauth("authorization_code_with_pkce") } }
      ] }]
    });
    const result = importPostman(state(), content);
    expect(result.state.requests[0].auth).toMatchObject({ type: "oauth2", oauthFlow: "client_credentials", token: "saved-token" });
    expect(result.state.requests[1].auth).toMatchObject({ type: "oauth2", oauthFlow: "authorization_code", authorizationUrl: "https://example.com/auth", oauthClientAuthentication: "body" });
  });
});

describe("OAuth", () => {
  it("interpreta a expiração do token e rejeita valores inválidos", async () => {
    const auth = { ...newAuth(), type: "oauth2" as const, tokenUrl: `${origin}/token-expiring` };
    const before = Date.now();
    const result = await obtainToken(auth, "c", state(), openExternal);
    expect(result.expiresAt).toBeGreaterThanOrEqual(before + 60000);
    expect(result.expiresAt).toBeLessThanOrEqual(Date.now() + 60000);
    await expect(obtainToken({ ...auth, tokenUrl: `${origin}/token-invalid-expiry` }, "c", state(), openExternal)).rejects.toThrow("expires_in inválido");
  });
  it("obtém token por Client Credentials e Authorization Code com PKCE", async () => {
    const r = request(origin);
    r.auth.type = "oauth2";
    r.auth.clientId = "client";
    r.auth.tokenUrl = `${origin}/token`;
    expect(await obtainToken({ ...r.auth, type: "oauth2" }, r.collectionId, state(), openExternal)).toEqual({ token: "oauth-token" });
    r.auth.oauthFlow = "authorization_code";
    r.auth.authorizationUrl = `${origin}/authorize`;
    expect(await obtainToken({ ...r.auth, type: "oauth2" }, r.collectionId, state(), openExternal)).toEqual({ token: "oauth-token" });
  });
  it("envia credenciais de senha e autenticação Basic do cliente com variáveis e usa o token herdado", async () => {
    const s = state();
    s.collections[0].variables = [
      { id: "u", key: "user", value: "login", secret: false, enabled: true },
      { id: "p", key: "pass", value: "senha", secret: true, enabled: true },
      { id: "s", key: "secret", value: "s:e cret", secret: true, enabled: true }
    ];
    const auth = { ...newAuth(), type: "oauth2" as const, oauthFlow: "password" as const, oauthClientAuthentication: "header" as const, tokenUrl: `${origin}/token`, clientId: "cl:ient", clientSecret: "{{secret}}", username: "{{user}}", password: "{{pass}}", scope: "read" };
    const { token } = await obtainToken(auth, "c", s, openExternal);
    expect(token).toBe("oauth-token");
    expect(tokenRequest.authorization).toBe(`Basic ${Buffer.from("cl%3Aient:s%3Ae+cret").toString("base64")}`);
    expect(Object.fromEntries(tokenRequest.params)).toEqual({ grant_type: "password", username: "login", password: "senha", scope: "read" });
    s.collections[0].auth = auth;
    const r = request(`${origin}/echo`);
    r.auth.type = "inherit";
    await expect(execute(r, s)).rejects.toThrow("Token OAuth ausente");
    s.collections[0].auth.token = token;
    expect(JSON.parse((await execute(r, s)).body).authorization).toBe("Bearer oauth-token");
    await obtainToken({ ...auth, oauthClientAuthentication: "body" }, "c", s, openExternal);
    expect(tokenRequest.authorization).toBeUndefined();
    expect(Object.fromEntries(tokenRequest.params)).toEqual({ grant_type: "password", client_id: "cl:ient", client_secret: "s:e cret", username: "login", password: "senha", scope: "read" });
    await expect(obtainToken({ ...auth, password: "" }, "c", s, openExternal)).rejects.toThrow("usuário e senha");
  });
});
