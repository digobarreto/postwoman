import type { Auth, Collection, RequestItem } from "../server/types";
import { buildFolderTree, folderPaths } from "./folder-tree";
import { HTTP_METHODS } from "./method";

export type CollectionSummary = {
  requestCount: number;
  folderCount: number;
  variableCount: number;
  activeVariableCount: number;
  authLabel: string;
  methodCounts: { method: string; count: number }[];
};

/** Returns a human-readable Portuguese label for a collection's authentication configuration. */
export function describeAuth(auth?: Auth): string {
  if (!auth || auth.type === "none") return "Nenhuma";
  if (auth.type === "basic") return "Basic Auth";
  if (auth.type === "bearer") return "Bearer Token";
  if (auth.type === "apikey") return auth.location === "query" ? "API Key (Query)" : "API Key (Header)";
  if (auth.type === "oauth2") {
    if (auth.oauthFlow === "password") return "OAuth 2.0 (Password Credentials)";
    if (auth.oauthFlow === "authorization_code") return "OAuth 2.0 (Authorization Code + PKCE)";
    return "OAuth 2.0 (Client Credentials)";
  }
  return `Não suportada (${auth.unsupportedType || "desconhecida"})`;
}

/** Computes counts and metadata displayed on the Collection Overview tab. */
export function summarizeCollection(collection: Collection, collectionRequests: RequestItem[]): CollectionSummary {
  const counts = new Map<string, number>();
  for (const req of collectionRequests) {
    const method = req.method.trim().toUpperCase() || "GET";
    counts.set(method, (counts.get(method) ?? 0) + 1);
  }
  const standardOrder = new Map<string, number>(HTTP_METHODS.map((m, index) => [m, index]));
  const methodCounts = Array.from(counts.entries())
    .sort(([a], [b]) => {
      const ia = standardOrder.get(a);
      const ib = standardOrder.get(b);
      if (ia !== undefined && ib !== undefined) return ia - ib;
      if (ia !== undefined) return -1;
      if (ib !== undefined) return 1;
      return a.localeCompare(b);
    })
    .map(([method, count]) => ({ method, count }));

  return {
    requestCount: collectionRequests.length,
    folderCount: folderPaths(buildFolderTree(collection.folders, collectionRequests)).length,
    variableCount: collection.variables.length,
    activeVariableCount: collection.variables.filter(v => v.enabled).length,
    authLabel: describeAuth(collection.auth),
    methodCounts
  };
}
