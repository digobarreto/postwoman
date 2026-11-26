import { afterAll, beforeAll, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { Storage } from "./storage";
import { createApp } from "./web";
import type { State } from "./types";

let directory: string;
let server: Server;
let origin: string;
const headers = { Authorization: "Bearer import-test", "Content-Type": "application/json" };
const collection = JSON.stringify({
  info: { name: "Importada", schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json" },
  event: [{}],
  item: [{ name: "Pasta", item: [{ name: "Teste", request: { method: "GET", url: "https://example.com" } }] }]
});
const environment = JSON.stringify({ _postman_variable_scope: "environment", name: "Ambiente", values: [] });

beforeAll(async () => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), "postwoman-import-"));
  const storage = await Storage.open(directory);
  server = createApp(storage, "import-test", path.resolve("dist"), async () => {});
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
  const file = path.join(directory, "postgirl.sqlite");
  if (fs.existsSync(file)) fs.unlinkSync(file);
  fs.rmdirSync(directory);
});

it("importa texto como nova collection e preserva avisos e dados existentes", async () => {
  const post = (content: string, collectionOnly?: boolean) => fetch(`${origin}/api/import`, {
    method: "POST", headers, body: JSON.stringify({ content, collectionOnly })
  });
  const first = await post(collection, true);
  expect(first.status).toBe(200);
  const firstResult = await first.json() as { state: State; warnings: string[] };
  expect(firstResult.state.collections[0].name).toBe("Importada");
  expect(firstResult.state.collections[0].folders).toEqual(["Pasta"]);
  expect(firstResult.state.requests[0].name).toBe("Teste");
  expect(firstResult.warnings.join(" ")).toContain("Scripts");
  const second = await post(collection, true);
  const secondResult = await second.json() as { state: State };
  expect(secondResult.state.collections).toHaveLength(2);
  expect(secondResult.state.collections[0].id).not.toBe(secondResult.state.collections[1].id);

  for (const [invalid, error] of [["{", "JSON inválido"], [environment, "não de um ambiente"]]) {
    const response = await post(invalid, true);
    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain(error);
  }
  const stateResponse = await fetch(`${origin}/api/state`, { headers });
  const persisted = await stateResponse.json() as State;
  expect(persisted.collections).toHaveLength(2);
  expect(persisted.environments).toHaveLength(0);

  const fromFile = await post(environment);
  expect(fromFile.status).toBe(200);
  expect(((await fromFile.json()) as { state: State }).state.environments[0].name).toBe("Ambiente");
});
