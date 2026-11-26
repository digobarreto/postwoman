import { expect, it } from "vitest";
import type { Collection, RequestItem } from "../server/types";
import { newAuth } from "../server/auth";
import { describeAuth, summarizeCollection } from "./collection-overview";

const makeRequest = (id: string, method: string, folder = ""): RequestItem => ({
  id,
  name: id,
  collectionId: "c1",
  folder,
  method,
  url: "https://example.com",
  params: [],
  headers: [],
  bodyType: "none",
  body: "",
  form: [],
  auth: { ...newAuth(), type: "inherit" }
});

it("descreve todos os tipos de autenticação da collection", () => {
  expect(describeAuth(undefined)).toBe("Nenhuma");
  expect(describeAuth(newAuth())).toBe("Nenhuma");
  expect(describeAuth({ ...newAuth(), type: "basic" })).toBe("Basic Auth");
  expect(describeAuth({ ...newAuth(), type: "bearer" })).toBe("Bearer Token");
  expect(describeAuth({ ...newAuth(), type: "apikey", location: "header" })).toBe("API Key (Header)");
  expect(describeAuth({ ...newAuth(), type: "apikey", location: "query" })).toBe("API Key (Query)");
  expect(describeAuth({ ...newAuth(), type: "oauth2", oauthFlow: "client_credentials" })).toBe("OAuth 2.0 (Client Credentials)");
  expect(describeAuth({ ...newAuth(), type: "oauth2", oauthFlow: "password" })).toBe("OAuth 2.0 (Password Credentials)");
  expect(describeAuth({ ...newAuth(), type: "oauth2", oauthFlow: "authorization_code" })).toBe("OAuth 2.0 (Authorization Code + PKCE)");
  expect(describeAuth({ ...newAuth(), type: "unsupported", unsupportedType: "digest" })).toBe("Não suportada (digest)");
});

it("resume requisições, pastas, variáveis, métodos e autenticação da collection", () => {
  const collection: Collection = {
    id: "c1",
    name: "SIISO",
    folders: ["Pessoa Física", "Pessoa Jurídica / Consulta"],
    variables: [
      { id: "v1", key: "host", value: "https://api.local", secret: false, enabled: true },
      { id: "v2", key: "old", value: "x", secret: false, enabled: false }
    ],
    auth: { ...newAuth(), type: "oauth2", oauthFlow: "password" }
  };
  const requests = [
    makeRequest("r1", "POST", "Pessoa Física"),
    makeRequest("r2", "GET", "Pessoa Jurídica / Consulta"),
    makeRequest("r3", "get", "Extra"),
    makeRequest("r4", "PURGE")
  ];

  const summary = summarizeCollection(collection, requests);
  expect(summary.requestCount).toBe(4);
  expect(summary.folderCount).toBe(4);
  expect(summary.variableCount).toBe(2);
  expect(summary.activeVariableCount).toBe(1);
  expect(summary.authLabel).toBe("OAuth 2.0 (Password Credentials)");
  expect(summary.methodCounts).toEqual([
    { method: "GET", count: 2 },
    { method: "POST", count: 1 },
    { method: "PURGE", count: 1 }
  ]);
});
