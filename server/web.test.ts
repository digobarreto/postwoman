import { afterAll, beforeAll, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createServer, request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Storage } from "./storage";
import { createApp } from "./web";
import { protectValues } from "./secrets";
import type { State } from "./types";
import { newAuth } from "./auth";

let directory: string;
let server: Server;
let target: Server;
let origin: string;
let targetOrigin: string;
let tokenParameters: URLSearchParams;
let tokenAuthorization: string | undefined;
let tokenCalls = 0;
let endpointCalls = 0;
let releaseDelayedToken: (() => void) | undefined;
let tokenWaiting: (() => void) | undefined;
const token = "test-session-token";

beforeAll(async () => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), "postgirl-web-test-"));
  const storage = await Storage.open(directory);
  server = createApp(storage, token, path.resolve("dist"), async () => {});
  target = createServer((req, res) => {
    if (req.url === "/token-delay") {
      req.resume();
      req.on("end", () => {
        releaseDelayedToken = () => res.writeHead(200, { "content-type": "application/json", connection: "close" }).end(JSON.stringify({ access_token: "delayed-token", expires_in: 3600 }));
        tokenWaiting?.();
      });
      return;
    }
    if (req.url === "/token" || req.url === "/token-fail") {
      let data = "";
      req.on("data", chunk => { data += chunk; });
      req.on("end", () => { tokenCalls++; tokenParameters = new URLSearchParams(data); tokenAuthorization = req.headers.authorization; if (req.url === "/token-fail") { res.writeHead(401, { connection: "close" }).end(); return; } res.writeHead(200, { "content-type": "application/json", connection: "close" }).end(JSON.stringify({ access_token: "collection-oauth-token", expires_in: 3600 })); });
      return;
    }
    endpointCalls++;
    let text = "";
    req.on("data", chunk => { text += chunk; });
    req.on("end", () => res.writeHead(200, { connection: "close" }).end(JSON.stringify({ body: text, authorization: req.headers.authorization })));
  });
  await Promise.all([new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve)), new Promise<void>(resolve => target.listen(0, "127.0.0.1", resolve))]);
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  targetOrigin = `http://127.0.0.1:${(target.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await Promise.all([new Promise<void>(resolve => server.close(() => resolve())), new Promise<void>(resolve => target.close(() => resolve()))]);
  const file = path.join(directory, "postgirl.sqlite");
  if (fs.existsSync(file)) fs.unlinkSync(file);
  fs.rmdirSync(directory);
});

it("protege e recupera valores reais pelo Windows", () => {
  const protectedValues = protectValues(["segredo-ação", "outro"], true);
  expect(protectedValues[0]).not.toContain("segredo");
  expect(protectValues(protectedValues, false)).toEqual(["segredo-ação", "outro"]);
  expect(() => protectValues(["inválido"], false)).toThrow("Falha na proteção");
}, 30000);

it("disponibiliza os ícones da PWA nas dimensões declaradas", async () => {
  const manifestResponse = await fetch(`${origin}/manifest.webmanifest`);
  expect(manifestResponse.status).toBe(200);
  const manifest = await manifestResponse.json() as { icons: { src: string; sizes: string; type: string }[] };
  for (const icon of manifest.icons) {
    const response = await fetch(new URL(icon.src, origin));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain(icon.type);
    const png = Buffer.from(await response.arrayBuffer());
    expect(png.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    expect(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`).toBe(icon.sizes);
  }
});

it("obtém e protege o token OAuth da collection e o usa na requisição herdada", async () => {
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Origin: origin };
  const post = (route: string, data: unknown) => fetch(`${origin}/api/${route}`, { method: "POST", headers, body: JSON.stringify(data) });
  const state: State = {
    collections: [{ id: "oauth-c", name: "OAuth", folders: [], variables: [], auth: { ...newAuth(), type: "oauth2", tokenUrl: `${targetOrigin}/token`, clientId: "client", clientSecret: "client-secret" } }],
    requests: [{ id: "oauth-r", name: "OAuth", collectionId: "oauth-c", folder: "", method: "GET", url: targetOrigin, params: [], headers: [], bodyType: "none", body: "", form: [], auth: { ...newAuth(), type: "inherit" } }],
    globals: [], environments: [], activeEnvironmentId: "", history: []
  };
  expect((await post("state", { state })).status).toBe(200);
  const tokenResult = await post("oauth", { id: "oauth-c", scope: "collection" });
  expect(tokenResult.status).toBe(200);
  expect(((await tokenResult.json()) as State).collections[0].auth?.token).toBe("collection-oauth-token");
  const file = fs.readFileSync(path.join(directory, "postgirl.sqlite"));
  expect(file.includes(Buffer.from("collection-oauth-token"))).toBe(false);
  expect(file.includes(Buffer.from("client-secret"))).toBe(false);
  const response = await post("send", { id: "oauth-r" });
  expect(response.status, JSON.stringify(await response.clone().json())).toBe(200);
  expect(JSON.parse((await response.json()).body).authorization).toBe("Bearer collection-oauth-token");
}, 90000);

it("importa OAuth de senha e obtém, reutiliza e renova automaticamente o token herdado", async () => {
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Origin: origin };
  const post = (route: string, data: unknown) => fetch(`${origin}/api/${route}`, { method: "POST", headers, body: JSON.stringify(data) });
  const state: State = { collections: [], requests: [], globals: [], environments: [], activeEnvironmentId: "", history: [] };
  expect((await post("state", { state })).status).toBe(200);
  const content = JSON.stringify({
    info: { name: "OAuth", schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json" },
    auth: { type: "oauth2", oauth2: [
      { key: "grant_type", value: "password_credentials" }, { key: "client_authentication", value: "header" },
      { key: "addTokenTo", value: "header" }, { key: "accessTokenUrl", value: "{{sso}}/token" },
      { key: "clientId", value: "client" }, { key: "clientSecret", value: "{{secret}}" },
      { key: "username", value: "{{user}}" }, { key: "password", value: "{{pass}}" }
    ] },
    variable: [{ key: "sso", value: targetOrigin }, { key: "secret", value: "imported-secret" }, { key: "user", value: "login" }, { key: "pass", value: "imported-password" }],
    item: [{ name: "Request", request: { url: `${targetOrigin}/echo` } }]
  });
  const importedResponse = await post("import", { content, collectionOnly: true });
  expect(importedResponse.status).toBe(200);
  const imported = await importedResponse.json() as { state: State };
  expect(imported.state.collections[0].auth?.type).toBe("oauth2");
  const file = fs.readFileSync(path.join(directory, "postgirl.sqlite"));
  expect(file.includes(Buffer.from("imported-secret"))).toBe(false);
  expect(file.includes(Buffer.from("imported-password"))).toBe(false);
  const before = tokenCalls;
  const send = () => post("send", { id: imported.state.requests[0].id });
  const response = await send();
  expect(response.status, JSON.stringify(await response.clone().json())).toBe(200);
  expect(JSON.parse((await response.json()).body).authorization).toBe("Bearer collection-oauth-token");
  expect(tokenCalls).toBe(before + 1);
  expect(tokenAuthorization).toBe(`Basic ${Buffer.from("client:imported-secret").toString("base64")}`);
  expect(Object.fromEntries(tokenParameters)).toEqual({ grant_type: "password", username: "login", password: "imported-password" });
  const read = async () => await (await fetch(`${origin}/api/state`, { headers })).json() as State;
  let saved = await read();
  expect(saved.collections[0].auth?.token).toBe("collection-oauth-token");
  expect(saved.collections[0].auth?.oauthExpiresAt).toBeGreaterThan(Date.now());
  expect(fs.readFileSync(path.join(directory, "postgirl.sqlite")).includes(Buffer.from("collection-oauth-token"))).toBe(false);
  expect((await send()).status).toBe(200);
  expect(tokenCalls).toBe(before + 1);
  saved.collections[0].auth!.oauthExpiresAt = Date.now() - 1;
  expect((await post("state", { state: saved })).status).toBe(200);
  expect((await send()).status).toBe(200);
  expect(tokenCalls).toBe(before + 2);
  saved = await read();
  saved.collections[0].variables.find(v => v.key === "pass")!.value = "new-password";
  expect((await post("state", { state: saved })).status).toBe(200);
  expect((await send()).status).toBe(200);
  expect(tokenCalls).toBe(before + 3);
  expect(tokenParameters.get("password")).toBe("new-password");
  saved = await read();
  saved.collections[0].auth!.token = "";
  saved.collections[0].auth!.tokenUrl = `${targetOrigin}/token-fail`;
  expect((await post("state", { state: saved })).status).toBe(200);
  const endpointBefore = endpointCalls;
  const failed = await send();
  expect(failed.status).toBe(400);
  expect((await failed.json() as { error: string }).error).toMatch(/OAuth retornou HTTP 401.*Basic no cabeçalho/);
  expect(endpointCalls).toBe(endpointBefore);
}, 180000);

it("respeita o token próprio e a opção de desativar obtenção automática", async () => {
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Origin: origin };
  const post = (route: string, data: unknown) => fetch(`${origin}/api/${route}`, { method: "POST", headers, body: JSON.stringify(data) });
  const state: State = {
    collections: [{ id: "c", name: "C", folders: [], variables: [], auth: { ...newAuth(), type: "oauth2", tokenUrl: `${targetOrigin}/token` } }],
    requests: [{ id: "r", name: "R", collectionId: "c", folder: "", method: "GET", url: targetOrigin, params: [], headers: [], bodyType: "none", body: "", form: [], auth: { ...newAuth(), type: "oauth2", token: "manual-token", oauthAutoToken: false } }],
    globals: [], environments: [], activeEnvironmentId: "", history: []
  };
  expect((await post("state", { state })).status).toBe(200);
  const before = tokenCalls;
  const first = await post("send", { id: "r" });
  expect(first.status).toBe(200);
  expect(JSON.parse((await first.json()).body).authorization).toBe("Bearer manual-token");
  expect(tokenCalls).toBe(before);
  state.requests[0].auth.token = "";
  expect((await post("state", { state })).status).toBe(200);
  const failed = await post("send", { id: "r" });
  expect(failed.status).toBe(400);
  expect((await failed.json() as { error: string }).error).toMatch(/Token OAuth ausente/);
  expect(tokenCalls).toBe(before);
  state.requests[0].auth = { ...newAuth(), type: "oauth2", tokenUrl: `${targetOrigin}/token` };
  expect((await post("state", { state })).status).toBe(200);
  const own = await post("send", { id: "r" });
  expect(own.status).toBe(200);
  expect(tokenCalls).toBe(before + 1);
  const saved = await (await fetch(`${origin}/api/state`, { headers })).json() as State;
  expect(saved.requests[0].auth.token).toBe("collection-oauth-token");
  expect(saved.collections[0].auth?.token).toBe("");
}, 180000);

it("não envia nem salva token quando a requisição muda durante a obtenção", async () => {
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Origin: origin };
  const post = (route: string, data: unknown) => fetch(`${origin}/api/${route}`, { method: "POST", headers, body: JSON.stringify(data) });
  const state: State = {
    collections: [{ id: "c", name: "C", folders: [], variables: [], auth: { ...newAuth(), type: "oauth2", tokenUrl: `${targetOrigin}/token-delay` } }],
    requests: [{ id: "r", name: "R", collectionId: "c", folder: "", method: "GET", url: targetOrigin, params: [], headers: [], bodyType: "none", body: "", form: [], auth: { ...newAuth(), type: "inherit" } }],
    globals: [], environments: [], activeEnvironmentId: "", history: []
  };
  expect((await post("state", { state })).status).toBe(200);
  const waiting = new Promise<void>(resolve => { tokenWaiting = resolve; });
  const before = endpointCalls;
  const pending = post("send", { id: "r" });
  await waiting;
  state.requests[0].name = "Alterada";
  expect((await post("state", { state })).status).toBe(200);
  releaseDelayedToken!();
  const response = await pending;
  expect(response.status).toBe(400);
  expect((await response.json() as { error: string }).error).toMatch(/alteradas durante a obtenção/);
  expect(endpointCalls).toBe(before);
  const saved = await (await fetch(`${origin}/api/state`, { headers })).json() as State;
  expect(saved.requests[0].name).toBe("Alterada");
  expect(saved.collections[0].auth?.token).toBe("");
  tokenWaiting = undefined;
  releaseDelayedToken = undefined;
}, 90000);

it("restringe a API e permite salvar, importar e enviar no servidor local", async () => {
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Origin: origin };
  expect((await fetch(`${origin}/api/state`)).status).toBe(401);
  expect((await fetch(`${origin}/api/state`, { headers: { ...headers, Origin: "https://example.com" } })).status).toBe(403);
  const invalidHost = await new Promise<number | undefined>((resolve, reject) => {
    const req = request(`${origin}/api/state`, { headers: { ...headers, host: "attacker.example" } }, res => { res.resume(); resolve(res.statusCode); });
    req.on("error", reject);
    req.end();
  });
  expect(invalidHost).toBe(403);
  const get = () => fetch(`${origin}/api/state`, { headers });
  const send = (route: string, data: unknown) => fetch(`${origin}/api/${route}`, { method: "POST", headers, body: JSON.stringify(data) });
  const state: State = { collections: [], requests: [], globals: [], environments: [], activeEnvironmentId: "", history: [] };
  state.collections.push({ id: "c", name: "Teste", folders: [], variables: [] });
  state.requests.push({ id: "r", name: "Teste", collectionId: "c", folder: "", method: "POST", url: targetOrigin, params: [], headers: [], bodyType: "formdata", body: "", form: [{ id: "file", key: "arquivo", value: "arquivo.txt", file: true, enabled: true }], auth: { type: "bearer", token: "secret-api-token", username: "", password: "", key: "", value: "", location: "header", oauthFlow: "client_credentials", authorizationUrl: "", tokenUrl: "", clientId: "", clientSecret: "", scope: "" } });
  expect((await send("state", { state })).status).toBe(200);
  expect(fs.readFileSync(path.join(directory, "postgirl.sqlite")).includes(Buffer.from("secret-api-token"))).toBe(false);
  const result = await (await send("send", { id: "r", attachments: { file: { name: "arquivo.txt", data: Buffer.from("teste-arquivo").toString("base64") } } })).json();
  const response = JSON.parse(result.body);
  expect(response.authorization).toBe("Bearer secret-api-token");
  expect(response.body).toContain("teste-arquivo");
  const reloaded = await (await get()).json() as State;
  expect(reloaded.history).toHaveLength(1);
  expect(reloaded.requests[0].auth.token).toBe("secret-api-token");
  const imported = await send("import", { content: JSON.stringify({ _postman_variable_scope: "environment", name: "Importado", values: [] }) });
  expect(imported.status).toBe(200);
  expect(((await imported.json()) as { state: State }).state.environments[0].name).toBe("Importado");
}, 90000);
