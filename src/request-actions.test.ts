import { expect, it } from "vitest";
import type { RequestItem } from "../server/types";
import { newAuth } from "../server/auth";
import { duplicateRequest, insertDuplicateRequest } from "./request-actions";

const sampleRequest = (id: string, name = "Consulta PJ"): RequestItem => ({
  id,
  name,
  collectionId: "c1",
  folder: "Pessoa Jurídica",
  method: "POST",
  url: "https://api.example.com/consulta",
  params: [{ id: "p1", key: "cnpj", value: "123", enabled: true }],
  headers: [{ id: "h1", key: "Accept", value: "application/json", enabled: true }],
  bodyType: "formdata",
  body: "",
  form: [{ id: "f1", key: "arquivo", value: "doc.pdf", enabled: true, file: true }],
  auth: { ...newAuth(), type: "bearer", token: "secret-token" }
});

it("duplica a requisição com cópia profunda e novos IDs únicos", () => {
  let next = 0;
  const makeId = () => `id-${++next}`;
  const source = sampleRequest("r1");

  const copy = duplicateRequest(source, makeId);

  expect(copy.id).toBe("id-1");
  expect(copy.name).toBe("Consulta PJ (cópia)");
  expect(copy.params.map(p => p.id)).toEqual(["id-2"]);
  expect(copy.headers.map(h => h.id)).toEqual(["id-3"]);
  expect(copy.form.map(f => f.id)).toEqual(["id-4"]);
  expect(copy.form[0]).toMatchObject({ key: "arquivo", value: "doc.pdf", file: true, enabled: true });

  copy.auth.token = "changed";
  copy.headers[0].value = "text/plain";
  copy.params[0].value = "999";
  copy.form[0].value = "other.pdf";

  expect(source.auth.token).toBe("secret-token");
  expect(source.headers[0].value).toBe("application/json");
  expect(source.params[0].value).toBe("123");
  expect(source.form[0].value).toBe("doc.pdf");
});

it("usa nome padrão quando a requisição original está sem nome e insere logo após a original", () => {
  const first = sampleRequest("r1", "   ");
  const second = sampleRequest("r2", "Outra");
  const copy = duplicateRequest(first, () => "r1-copy");

  expect(copy.name).toBe("Sem nome (cópia)");

  const list = [first, second];
  const updated = insertDuplicateRequest(list, "r1", copy);

  expect(list.map(r => r.id)).toEqual(["r1", "r2"]);
  expect(updated.map(r => r.id)).toEqual(["r1", "r1-copy", "r2"]);
  expect(insertDuplicateRequest(list, "inexistente", copy).map(r => r.id)).toEqual(["r1", "r2", "r1-copy"]);
});
