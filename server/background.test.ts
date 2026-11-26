import { afterEach, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

vi.mock("./session", () => ({ getSessionToken: () => "test-session-token" }));
import { main } from "./main";

const servers: Server[] = [];
const directory = fs.mkdtempSync(path.join(os.tmpdir(), "postwoman-background-"));
afterEach(async () => {
  for (const server of servers.splice(0)) await new Promise<void>(resolve => server.close(() => resolve()));
  vi.unstubAllEnvs();
  fs.rmdirSync(path.join(directory, "postgirl"));
  fs.rmdirSync(directory);
});

it("inicia o servidor, reutiliza uma instância autenticada e rejeita outra ocupando a porta", async () => {
  const reservation = createServer();
  await new Promise<void>(resolve => reservation.listen(0, "127.0.0.1", resolve));
  const port = (reservation.address() as AddressInfo).port;
  await new Promise<void>(resolve => reservation.close(() => resolve()));
  vi.stubEnv("APPDATA", directory);
  vi.stubEnv("POSTWOMAN_PORT", String(port));
  const launch = vi.fn(async () => "browser" as const);
  const server = await main(true, launch);
  if (!server) throw new Error("Servidor não iniciado.");
  servers.push(server);
  const health = await fetch(`http://127.0.0.1:${port}/api/health`, { headers: { Authorization: "Bearer test-session-token" } });
  expect(health.status).toBe(200);
  expect((await fetch(`http://127.0.0.1:${port}/api/health`)).status).toBe(401);
  expect((await fetch(`http://127.0.0.1:${port}/api/shutdown`, { method: "POST" })).status).toBe(401);
  expect(await main(true, launch)).toBeUndefined();
  expect(launch).toHaveBeenCalledTimes(2);
  expect(launch).toHaveBeenCalledWith(`http://127.0.0.1:${port}/#test-session-token`);
  const restarted = await main(true, launch, true);
  if (!restarted) throw new Error("Servidor reiniciado não iniciou.");
  servers.pop();
  servers.push(restarted);
  expect(launch).toHaveBeenCalledTimes(3);
  await new Promise<void>(resolve => restarted.close(() => resolve()));
  servers.pop();
  const other = createServer((_req, res) => res.writeHead(401).end());
  await new Promise<void>(resolve => other.listen(port, "127.0.0.1", resolve));
  servers.push(other);
  await expect(main(true, launch)).rejects.toThrow("ocupada por outro serviço");
  expect(launch).toHaveBeenCalledTimes(3);
}, 30000);
