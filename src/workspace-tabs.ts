export type CollectionSubTab = "overview" | "auth" | "variables";

export type WorkspaceTab =
  | { kind: "request"; id: string }
  | { kind: "collection"; collectionId: string };

/** Returns a stable unique key for a workspace tab. */
export const tabKey = (tab: WorkspaceTab): string =>
  tab.kind === "request" ? `request:${tab.id}` : `collection:${tab.collectionId}`;

/** Opens a workspace tab without duplicating an already-open tab of the same key. */
export function openWorkspaceTab(tabs: WorkspaceTab[], target: WorkspaceTab): { tabs: WorkspaceTab[]; activeKey: string } {
  const key = tabKey(target);
  const exists = tabs.some(tab => tabKey(tab) === key);
  return { tabs: exists ? tabs : [...tabs, target], activeKey: key };
}

/** Closes one or more workspace tabs and picks an adjacent remaining tab if the active one closed. */
export function closeWorkspaceTabs(tabs: WorkspaceTab[], activeKey: string, keysToClose: string[]): { tabs: WorkspaceTab[]; activeKey: string } {
  const closed = new Set(keysToClose);
  const remaining = tabs.filter(tab => !closed.has(tabKey(tab)));
  if (!closed.has(activeKey)) return { tabs: remaining, activeKey };
  const closedIndex = tabs.findIndex(tab => tabKey(tab) === activeKey);
  const nextIndex = Math.min(Math.max(closedIndex - 1, 0), remaining.length - 1);
  return { tabs: remaining, activeKey: remaining[nextIndex] ? tabKey(remaining[nextIndex]) : "" };
}
