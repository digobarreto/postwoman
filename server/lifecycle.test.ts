import { afterEach, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Storage } from "./storage";
import { createApp, type AppOptions } from "./web";

const require = createRequire(import.meta.url);
const { stopServer } = require("../stop.cjs") as {
  stopServer: (options?: { port?: number; appDataDir?: string; token?: string; host?: string; waitTimeoutMs?: number }) => Promise<{ stopped: boolean; reason: string }>;
};

const token = "lifecycle-test-token";
const tempDirs: string[] = [];
const servers: Server[] = [];

async function startTestApp(options: AppOptions = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "postwoman-lifecycle-"));
  tempDirs.push(dir);
  const storage = await Storage.open(dir);
  const server = createApp(storage, token, path.resolve("dist"), async () => {}, options);
  servers.push(server);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  const origin = `http://127.0.0.1:${port}`;
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Origin: origin };
  return { server, port, origin, headers };
}

afterEach(async () => {
  for (const server of servers.splice(0)) {
    if (server.listening) {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  }
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

it("exige autenticação para registrar conexão e desconexão de cliente", async () => {
  const { origin } = await startTestApp({ autoStopOnClose: true, shutdownGraceMs: 200 });
  expect((await fetch(`${origin}/api/client/connect`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ clientId: "a" }) })).status).toBe(401);
  expect((await fetch(`${origin}/api/client/disconnect`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ clientId: "a" }) })).status).toBe(401);
});

it("encerra automaticamente quando a única aba desconecta e mantém ativo enquanto houver outra aba", async () => {
  const { server, origin, headers } = await startTestApp({ autoStopOnClose: true, shutdownGraceMs: 120 });
  const closed = new Promise<void>(resolve => server.once("close", resolve));

  expect((await fetch(`${origin}/api/client/connect`, { method: "POST", headers, body: JSON.stringify({ clientId: "tab-1" }) })).status).toBe(200);
  expect((await fetch(`${origin}/api/client/connect`, { method: "POST", headers, body: JSON.stringify({ clientId: "tab-2" }) })).status).toBe(200);

  const firstOut = await fetch(`${origin}/api/client/disconnect`, { method: "POST", headers, body: JSON.stringify({ clientId: "tab-1" }) });
  expect(await firstOut.json()).toEqual({ ok: true, clients: 1 });

  await new Promise(resolve => setTimeout(resolve, 180));
  expect(server.listening).toBe(true);

  const secondOut = await fetch(`${origin}/api/client/disconnect`, { method: "POST", headers, body: JSON.stringify({ clientId: "tab-2" }) });
  expect(await secondOut.json()).toEqual({ ok: true, clients: 0 });

  await closed;
  expect(server.listening).toBe(false);
});

it("cancela o encerramento automático durante recarregamento da página", async () => {
  const { server, origin, headers } = await startTestApp({ autoStopOnClose: true, shutdownGraceMs: 150 });

  await fetch(`${origin}/api/client/connect`, { method: "POST", headers, body: JSON.stringify({ clientId: "tab-1" }) });
  await fetch(`${origin}/api/client/disconnect`, { method: "POST", headers, body: JSON.stringify({ clientId: "tab-1" }) });

  await new Promise(resolve => setTimeout(resolve, 40));
  expect((await fetch(`${origin}/`)).status).toBe(200);
  await fetch(`${origin}/api/client/connect`, { method: "POST", headers, body: JSON.stringify({ clientId: "tab-2" }) });

  await new Promise(resolve => setTimeout(resolve, 200));
  expect(server.listening).toBe(true);
});

it("encerra o servidor via stopServer e retorna not-running quando já estiver parado", async () => {
  const { server, port } = await startTestApp({ autoStopOnClose: false });

  const stopped = await stopServer({ port, token, host: "127.0.0.1", waitTimeoutMs: 3000 });
  expect(stopped).toEqual({ stopped: true, reason: "stopped" });
  expect(server.listening).toBe(false);

  const alreadyStopped = await stopServer({ port, token, host: "127.0.0.1" });
  expect(alreadyStopped).toEqual({ stopped: false, reason: "not-running" });
});
