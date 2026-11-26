import { afterAll, beforeAll, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { State } from "./types";

const mocks = vi.hoisted(() => ({ directory: "", available: true, protect: vi.fn((values: string[]) => values.map(value => value.split("").reverse().join(""))) }));
vi.mock("./secrets", () => ({ protectValues: (values: string[]) => {
  if (!mocks.available) throw new Error("Proteção de dados indisponível");
  return mocks.protect(values);
} }));
import { Storage } from "./storage";
import { newAuth } from "./auth";

beforeAll(() => { mocks.directory = fs.mkdtempSync(path.join(os.tmpdir(), "postgirl-test-")); });
afterAll(() => { fs.unlinkSync(path.join(mocks.directory, "postgirl.sqlite")); fs.rmdirSync(mocks.directory); });

it("persiste segredos protegidos, reabre o banco e falha sem proteção", async () => {
  const state: State = {
    collections: [], requests: [], environments: [], activeEnvironmentId: "", history: [],
    globals: [{ id: "v", key: "key", value: "private-token", enabled: true, secret: true }]
  };
  const storage = await Storage.open(mocks.directory);
  storage.save(state);
  expect(mocks.protect).toHaveBeenCalledWith(["private-token"]);
  expect(fs.readFileSync(path.join(mocks.directory, "postgirl.sqlite")).includes(Buffer.from("private-token"))).toBe(false);
  expect((await Storage.open(mocks.directory)).read().globals[0].value).toBe("private-token");
  mocks.available = false;
  expect(() => storage.save(state)).toThrow("Proteção de dados");
  mocks.available = true;
  expect(storage.read().globals[0].value).toBe("private-token");
});

it("protege segredos da collection e preserva a autenticação de dados antigos", async () => {
  const storage = await Storage.open(mocks.directory);
  const state: State = {
    collections: [{ id: "c", name: "C", variables: [], folders: [], auth: { ...newAuth(), type: "basic", username: "local-user", password: "collection-password" } }, { id: "old", name: "Antiga", variables: [], folders: [] }],
    requests: [{ id: "r", name: "Antiga", collectionId: "old", folder: "", method: "GET", url: "http://localhost", params: [], headers: [], bodyType: "none", body: "", form: [], auth: newAuth() }],
    environments: [], activeEnvironmentId: "", history: [], globals: []
  };
  storage.save(state);
  expect(fs.readFileSync(path.join(mocks.directory, "postgirl.sqlite")).includes(Buffer.from("collection-password"))).toBe(false);
  const reloaded = (await Storage.open(mocks.directory)).read();
  expect(reloaded.collections[0].auth).toMatchObject({ type: "basic", username: "local-user", password: "collection-password" });
  expect(reloaded.collections[1].auth?.type).toBe("none");
  expect(reloaded.requests[0].auth.type).toBe("none");
});

it("salva a configuração TLS global sem promovê-la automaticamente de requisições antigas", async () => {
  const storage = await Storage.open(mocks.directory);
  const state: State = {
    collections: [], environments: [], activeEnvironmentId: "", history: [], globals: [],
    requests: [{ id: "r", name: "R", collectionId: "c", folder: "", method: "GET", url: "https://localhost", params: [], headers: [], bodyType: "none", body: "", form: [], auth: newAuth(), skipTlsVerification: true }]
  };
  storage.save(state);
  expect((await Storage.open(mocks.directory)).read().settings?.skipTlsVerification).not.toBe(true);
  state.settings = { skipTlsVerification: true };
  storage.save(state);
  expect((await Storage.open(mocks.directory)).read().settings?.skipTlsVerification).toBe(true);
  state.settings.skipTlsVerification = false;
  storage.save(state);
  expect((await Storage.open(mocks.directory)).read().settings?.skipTlsVerification).toBe(false);
});
