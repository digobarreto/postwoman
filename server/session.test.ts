import { afterAll, beforeAll, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { getSessionToken } from "./session";

let directory: string;
beforeAll(() => { directory = fs.mkdtempSync(path.join(os.tmpdir(), "postwoman-session-")); });
afterAll(() => { fs.unlinkSync(path.join(directory, "session.key")); fs.rmdirSync(directory); });

it("mantém a chave protegida entre inicializações e não recria uma chave inválida", () => {
  const first = getSessionToken(directory);
  const file = path.join(directory, "session.key");
  expect(fs.readFileSync(file, "utf8")).not.toContain(first);
  expect(getSessionToken(directory)).toBe(first);
  fs.writeFileSync(file, "chave-invalida");
  expect(() => getSessionToken(directory)).toThrow();
  expect(fs.readFileSync(file, "utf8")).toBe("chave-invalida");
}, 30000);
