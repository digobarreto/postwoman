import type { Auth, RequestItem, State } from "./types";

export const newAuth = (): Auth => ({ type: "none", username: "", password: "", token: "", key: "", value: "", location: "header", oauthFlow: "client_credentials", authorizationUrl: "", tokenUrl: "", clientId: "", clientSecret: "", scope: "" });

export function resolveAuth(item: RequestItem, state: State): Auth {
  if (item.auth.type !== "inherit") return { ...item.auth, type: item.auth.type };
  const collection = state.collections.find(c => c.id === item.collectionId);
  if (!collection) throw new Error("Collection da requisição não encontrada.");
  return collection.auth ?? newAuth();
}
