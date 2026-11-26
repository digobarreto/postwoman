import { expect, it } from "vitest";
import { formatResponseBody } from "./response";

it("formata JSON sem alterar números, chaves repetidas ou conteúdo das strings", () => {
  const input = '{"n":9007199254740993,"n":1e1000,"text":"[,] { \\"x\\" }","a":[{},[],true,null]}';
  expect(formatResponseBody(input)).toBe('{\n  "n": 9007199254740993,\n  "n": 1e1000,\n  "text": "[,] { \\"x\\" }",\n  "a": [\n    {},\n    [],\n    true,\n    null\n  ]\n}');
  expect(formatResponseBody('["_replicator","_users"]')).toBe('[\n  "_replicator",\n  "_users"\n]');
});

it("mantém texto não JSON e evita expandir estruturas profundamente aninhadas", () => {
  expect(formatResponseBody("resposta sem JSON\n")).toBe("resposta sem JSON\n");
  const deeplyNested = "[".repeat(102) + "0" + "]".repeat(102);
  expect(formatResponseBody(deeplyNested)).toBe(deeplyNested);
});
