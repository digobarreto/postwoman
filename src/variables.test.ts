import { expect, it } from "vitest";
import type { State } from "../server/types";
import { applyVariableEdit, parseVariableSegments, resolveVariableInfo, scopeLabel } from "./variables";

const baseState = (): State => ({
  collections: [
    {
      id: "c1",
      name: "Minha API",
      folders: [],
      variables: [
        { id: "cv1", key: "SERVIDOR", value: "https://col.exemplo", secret: false, enabled: true },
        { id: "cv2", key: "APENAS_COL", value: "col-val", secret: false, enabled: true }
      ]
    }
  ],
  requests: [],
  globals: [
    { id: "gv1", key: "SERVIDOR", value: "https://global.exemplo", secret: false, enabled: true },
    { id: "gv2", key: "TOKEN", value: "segredo-123", secret: true, enabled: true },
    { id: "gv3", key: "DESATIVADA", value: "off", secret: false, enabled: false }
  ],
  environments: [
    {
      id: "e1",
      name: "Homologação",
      variables: [
        { id: "ev1", key: "SERVIDOR", value: "https://hml.exemplo", secret: false, enabled: true },
        { id: "ev2", key: "DUP", value: "primeiro", secret: false, enabled: true },
        { id: "ev3", key: "DUP", value: "segundo", secret: false, enabled: true }
      ]
    }
  ],
  activeEnvironmentId: "e1",
  history: []
});

it("divide texto em segmentos de texto e tokens de variável", () => {
  expect(parseVariableSegments("https://{{SERVIDOR}}/v1/{{RECURSO}}?a=1")).toEqual([
    { type: "text", text: "https://" },
    { type: "variable", raw: "{{SERVIDOR}}", name: "SERVIDOR" },
    { type: "text", text: "/v1/" },
    { type: "variable", raw: "{{RECURSO}}", name: "RECURSO" },
    { type: "text", text: "?a=1" }
  ]);
  expect(parseVariableSegments("sem variaveis")).toEqual([{ type: "text", text: "sem variaveis" }]);
  expect(parseVariableSegments("")).toEqual([]);
});

it("resolve variáveis respeitando precedência ambiente > collection > global e última ocorrência", () => {
  const state = baseState();

  const envWin = resolveVariableInfo("SERVIDOR", state, "c1");
  expect(envWin).toEqual({
    key: "SERVIDOR",
    found: true,
    enabled: true,
    value: "https://hml.exemplo",
    secret: false,
    scope: "environment",
    scopeName: "Homologação",
    variableId: "ev1",
    overriddenScopes: ["collection", "global"]
  });

  const colWin = resolveVariableInfo("SERVIDOR", { ...state, activeEnvironmentId: "" }, "c1");
  expect(colWin.scope).toBe("collection");
  expect(colWin.value).toBe("https://col.exemplo");
  expect(colWin.overriddenScopes).toEqual(["global"]);

  const dupWin = resolveVariableInfo("DUP", state, "c1");
  expect(dupWin.value).toBe("segundo");
  expect(dupWin.variableId).toBe("ev3");

  const secretGlobal = resolveVariableInfo("TOKEN", state, "c1");
  expect(secretGlobal).toMatchObject({ found: true, enabled: true, secret: true, scope: "global", value: "segredo-123" });

  const disabled = resolveVariableInfo("DESATIVADA", state, "c1");
  expect(disabled).toMatchObject({ found: true, enabled: false, scope: "global", value: "off" });

  const missing = resolveVariableInfo("INEXISTENTE", state, "c1");
  expect(missing).toEqual({ key: "INEXISTENTE", found: false, enabled: false, value: "", secret: false });
});

it("atualiza variável existente e cria nova variável no escopo escolhido", () => {
  const state = baseState();

  const updatedEnv = applyVariableEdit(state, {
    key: "SERVIDOR",
    value: "https://novo.exemplo",
    scope: "environment",
    variableId: "ev1",
    createId: () => "new-id"
  });
  expect(resolveVariableInfo("SERVIDOR", updatedEnv, "c1").value).toBe("https://novo.exemplo");
  expect(resolveVariableInfo("SERVIDOR", state, "c1").value).toBe("https://hml.exemplo");

  const createdCol = applyVariableEdit(state, {
    key: "NOVA_COL",
    value: "abc",
    scope: "collection",
    collectionId: "c1",
    secret: true,
    createId: () => "new-col-id"
  });
  expect(resolveVariableInfo("NOVA_COL", createdCol, "c1")).toMatchObject({
    found: true,
    enabled: true,
    value: "abc",
    secret: true,
    scope: "collection",
    variableId: "new-col-id"
  });

  const createdGlobal = applyVariableEdit(state, {
    key: "NOVA_GLOBAL",
    value: "xyz",
    scope: "global",
    createId: () => "new-global-id"
  });
  expect(resolveVariableInfo("NOVA_GLOBAL", createdGlobal)).toMatchObject({
    found: true,
    enabled: true,
    value: "xyz",
    scope: "global",
    variableId: "new-global-id"
  });

  expect(scopeLabel("environment", "Prod")).toBe("Ambiente: Prod");
  expect(scopeLabel("collection", "API")).toBe("Collection: API");
  expect(scopeLabel("global")).toBe("Global");
});
