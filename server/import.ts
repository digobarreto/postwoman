import { randomUUID } from "node:crypto";
import type { Auth, Entry, RequestItem, State, Variable } from "./types";
import { newAuth } from "./auth";

type Obj = Record<string, unknown>;
const object = (v: unknown): Obj => v !== null && typeof v === "object" && !Array.isArray(v) ? v as Obj : {};
const text = (v: unknown): string => typeof v === "string" ? v : "";
const list = (v: unknown): unknown[] => Array.isArray(v) ? v : [];
const id = () => randomUUID();
const entries = (v: unknown): Entry[] => list(v).map(object).map(x => ({ id: id(), key: text(x.key), value: text(x.value), enabled: x.disabled !== true }));
const variables = (v: unknown): Variable[] => list(v).map(object).map(x => ({ id: id(), key: text(x.key), value: text(x.value), secret: x.type === "secret", enabled: x.disabled !== true && x.enabled !== false }));

export function importPostman(state: State, content: string, collectionOnly = false): { state: State; warnings: string[] } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error("JSON inválido. Confira o conteúdo e tente novamente.");
    throw error;
  }
  const root = object(parsed);
  const next = structuredClone(state);
  const warnings: string[] = [];
  if (root._postman_variable_scope === "environment" && Array.isArray(root.values)) {
    if (collectionOnly) throw new Error("Cole o JSON de uma collection Postman, não de um ambiente.");
    next.environments.push({ id: id(), name: text(root.name) || "Ambiente importado", variables: variables(root.values) });
    return { state: next, warnings };
  }
  const info = object(root.info);
  if (!text(info.schema).includes("collection/v2.1.0/collection.json") || !Array.isArray(root.item)) {
    throw new Error(collectionOnly ? "O JSON não é uma collection Postman v2.1 válida." : "Arquivo não é uma collection Postman v2.1 nem um ambiente válido.");
  }
  const collectionId = id();
  const secretVariableNames = new Set<string>();
  const parseAuth = (raw: unknown, scope: string): Auth | undefined => {
    if (raw === undefined || raw === null) return undefined;
    const imported = object(raw);
    const type = text(imported.type);
    if (type === "inherit") return undefined;
    const values = new Map(list(imported[type]).map(object).map(x => [text(x.key), text(x.value)]));
    const auth = newAuth();
    if (type === "noauth") return auth;
    if (type === "basic") { auth.type = "basic"; auth.username = values.get("username") || ""; auth.password = values.get("password") || ""; }
    else if (type === "bearer") { auth.type = "bearer"; auth.token = values.get("token") || ""; }
    else if (type === "apikey") { auth.type = "apikey"; auth.key = values.get("key") || ""; auth.value = values.get("value") || ""; auth.location = values.get("in") === "query" ? "query" : "header"; }
    else if (type === "oauth2") {
      const grant = values.get("grant_type") || "";
      const clientAuthentication = values.get("client_authentication") || "body";
      const destination = values.get("addTokenTo") || "header";
      const activeParams = (name: string) => list(imported.oauth2).map(object).some(x => x.key === name && list(x.value).some(param => object(param).disabled !== true));
      if (!["password_credentials", "client_credentials", "authorization_code_with_pkce"].includes(grant) || !["header", "body"].includes(clientAuthentication) || destination !== "header" || activeParams("tokenRequestParams") || (grant === "authorization_code_with_pkce" && activeParams("authRequestParams"))) {
        auth.type = "unsupported";
        auth.unsupportedType = "oauth2";
        warnings.push(`Configuração OAuth 2.0 não suportada em ${scope} (fluxo, destino do token, autenticação do cliente ou parâmetros adicionais). Configure-a antes de enviar.`);
      } else {
        auth.type = "oauth2";
        auth.oauthFlow = grant === "password_credentials" ? "password" : grant === "authorization_code_with_pkce" ? "authorization_code" : "client_credentials";
        auth.oauthClientAuthentication = clientAuthentication === "header" ? "header" : "body";
        auth.tokenUrl = values.get("accessTokenUrl") || "";
        auth.authorizationUrl = values.get("authUrl") || "";
        auth.clientId = values.get("clientId") || "";
        auth.clientSecret = values.get("clientSecret") || "";
        auth.username = values.get("username") || "";
        auth.password = values.get("password") || "";
        auth.scope = values.get("scope") || "";
        auth.token = values.get("accessToken") || "";
        for (const secret of [auth.clientSecret, auth.password, auth.token]) {
          for (const match of secret.matchAll(/\{\{([^{}]+)\}\}/g)) secretVariableNames.add(match[1]);
        }
      }
    }
    else { auth.type = "unsupported"; auth.unsupportedType = type || "desconhecida"; warnings.push(`Autenticação não suportada em ${scope}: ${auth.unsupportedType}. Configure uma autenticação antes de enviar.`); }
    return auth;
  };
  const rawDescription = info.description;
  const description = typeof rawDescription === "string" ? rawDescription : text(object(rawDescription).content);
  const collection = { id: collectionId, name: text(info.name) || "Collection importada", ...(description ? { description } : {}), variables: variables(root.variable), folders: [] as string[], auth: parseAuth(root.auth, "collection") ?? newAuth() };
  next.collections.push(collection);
  if (root.event) warnings.push("Scripts da collection não são executados nem importados.");
  const visit = (items: unknown[], folder: string, folderAuth?: Auth) => {
    for (const raw of items) {
      const item = object(raw);
      const name = text(item.name) || "Sem nome";
      if (item.event) warnings.push(`Scripts ignorados: ${name}`);
      if (Array.isArray(item.item)) {
        const folderPath = folder ? `${folder} / ${name}` : name;
        if (!collection.folders.includes(folderPath)) collection.folders.push(folderPath);
        const ownFolderAuth = parseAuth(item.auth, `pasta ${folderPath}`);
        if (ownFolderAuth) warnings.push(`Autenticação da pasta ${folderPath} foi copiada para as requisições que a herdam.`);
        visit(item.item, folderPath, ownFolderAuth ?? folderAuth);
        continue;
      }
      const request = object(item.request);
      const urlObject = object(request.url);
      const url = typeof request.url === "string" ? request.url : text(urlObject.raw);
      if (!url) { warnings.push(`Requisição sem URL ignorada: ${name}`); continue; }
      const auth = parseAuth(request.auth, `requisição ${name}`) ?? (folderAuth ? { ...folderAuth } : { ...newAuth(), type: "inherit" as const });
      const sourceBody = object(request.body);
      let bodyType: RequestItem["bodyType"] = "none";
      let body = "";
      let form: Entry[] = [];
      if (sourceBody.mode === "raw") { bodyType = object(object(sourceBody.options).raw).language === "json" ? "json" : "text"; body = text(sourceBody.raw); }
      else if (sourceBody.mode === "urlencoded") {
        bodyType = "urlencoded";
        form = entries(sourceBody.urlencoded);
      } else if (sourceBody.mode === "formdata") {
        bodyType = "formdata";
        form = list(sourceBody.formdata).map(object).map(field => {
          const file = field.type === "file";
          if (file) warnings.push(`Arquivo de form-data precisa ser selecionado novamente: ${name}`);
          return { id: id(), key: text(field.key), value: file ? "" : text(field.value), enabled: !file && field.disabled !== true, file };
        });
      } else if (sourceBody.mode) warnings.push(`Body não suportado em ${name}: ${text(sourceBody.mode)}`);
      if (list(urlObject.query).some(q => object(q).disabled === true)) warnings.push(`Confira os parâmetros desativados na URL importada: ${name}`);
      if (item.response) warnings.push(`Respostas salvas ignoradas: ${name}`);
      next.requests.push({ id: id(), name, collectionId, folder, method: text(request.method) || "GET", url, params: [], headers: entries(request.header), bodyType, body, form, auth });
    }
  };
  visit(root.item, "");
  for (const variable of collection.variables) if (secretVariableNames.has(variable.key)) variable.secret = true;
  return { state: next, warnings };
}
