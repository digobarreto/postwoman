import { expect, it } from "vitest";
import { closeWorkspaceTabs, openWorkspaceTab, tabKey, type WorkspaceTab } from "./workspace-tabs";

it("abre abas de requisição e de collection sem duplicar", () => {
  const reqTab: WorkspaceTab = { kind: "request", id: "r1" };
  const colTab: WorkspaceTab = { kind: "collection", collectionId: "c1" };

  const first = openWorkspaceTab([], reqTab);
  expect(first.tabs).toEqual([reqTab]);
  expect(first.activeKey).toBe("request:r1");

  const second = openWorkspaceTab(first.tabs, colTab);
  expect(second.tabs).toEqual([reqTab, colTab]);
  expect(second.activeKey).toBe("collection:c1");

  const repeated = openWorkspaceTab(second.tabs, reqTab);
  expect(repeated.tabs).toEqual([reqTab, colTab]);
  expect(repeated.activeKey).toBe("request:r1");
});

it("mantém a aba ativa ao fechar uma aba inativa e escolhe uma adjacente ao fechar a ativa", () => {
  const tabs: WorkspaceTab[] = [
    { kind: "request", id: "r1" },
    { kind: "collection", collectionId: "c1" },
    { kind: "request", id: "r2" }
  ];

  const kept = closeWorkspaceTabs(tabs, "request:r2", ["request:r1"]);
  expect(kept.tabs.map(tabKey)).toEqual(["collection:c1", "request:r2"]);
  expect(kept.activeKey).toBe("request:r2");

  const adjacent = closeWorkspaceTabs(tabs, "collection:c1", ["collection:c1"]);
  expect(adjacent.tabs.map(tabKey)).toEqual(["request:r1", "request:r2"]);
  expect(adjacent.activeKey).toBe("request:r1");

  const firstClosed = closeWorkspaceTabs(tabs, "request:r1", ["request:r1"]);
  expect(firstClosed.activeKey).toBe("collection:c1");
});

it("limpa activeKey quando todas as abas da collection excluída são fechadas", () => {
  const tabs: WorkspaceTab[] = [
    { kind: "request", id: "r1" },
    { kind: "collection", collectionId: "c1" }
  ];
  const result = closeWorkspaceTabs(tabs, "collection:c1", ["request:r1", "collection:c1"]);
  expect(result.tabs).toEqual([]);
  expect(result.activeKey).toBe("");
});
