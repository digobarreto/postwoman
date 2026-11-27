import type { State, Variable } from "../server/types";

export type VariableScope = "environment" | "collection" | "global";

export type TextSegment =
  | { type: "text"; text: string }
  | { type: "variable"; raw: string; name: string };

export type ResolvedVariable = {
  key: string;
  found: boolean;
  enabled: boolean;
  value: string;
  secret: boolean;
  scope?: VariableScope;
  scopeName?: string;
  variableId?: string;
  overriddenScopes?: VariableScope[];
};

const VARIABLE_TOKEN_RE = /(\{\{[^{}]+\}\})/g;

/** Splits text into plain text segments and `{{variable}}` tokens. */
export function parseVariableSegments(text: string): TextSegment[] {
  if (!text) return [];
  const parts = text.split(VARIABLE_TOKEN_RE);
  const segments: TextSegment[] = [];
  for (const part of parts) {
    if (!part) continue;
    if (part.startsWith("{{") && part.endsWith("}}") && part.length > 4) {
      segments.push({ type: "variable", raw: part, name: part.slice(2, -2) });
    } else {
      segments.push({ type: "text", text: part });
    }
  }
  return segments;
}

function findLastMatch(variables: Variable[], key: string, enabledOnly: boolean): Variable | undefined {
  for (let i = variables.length - 1; i >= 0; i--) {
    const item = variables[i];
    if (item.key === key && (!enabledOnly || item.enabled)) return item;
  }
  return undefined;
}

/** Resolves a variable name following Postwoman precedence: active environment > collection > global. */
export function resolveVariableInfo(key: string, state: State, collectionId?: string): ResolvedVariable {
  const environment = state.environments.find(e => e.id === state.activeEnvironmentId);
  const collection = collectionId ? state.collections.find(c => c.id === collectionId) : undefined;

  const scopes: { scope: VariableScope; scopeName?: string; variables: Variable[] }[] = [];
  if (environment) scopes.push({ scope: "environment", scopeName: environment.name, variables: environment.variables });
  if (collection) scopes.push({ scope: "collection", scopeName: collection.name, variables: collection.variables });
  scopes.push({ scope: "global", variables: state.globals });

  const enabledMatches: { scope: VariableScope; scopeName?: string; variable: Variable }[] = [];
  for (const entry of scopes) {
    const match = findLastMatch(entry.variables, key, true);
    if (match) enabledMatches.push({ scope: entry.scope, scopeName: entry.scopeName, variable: match });
  }

  if (enabledMatches.length > 0) {
    const winner = enabledMatches[0];
    const overriddenScopes = enabledMatches.slice(1).map(item => item.scope);
    return {
      key,
      found: true,
      enabled: true,
      value: winner.variable.value,
      secret: winner.variable.secret,
      scope: winner.scope,
      scopeName: winner.scopeName,
      variableId: winner.variable.id,
      ...(overriddenScopes.length > 0 ? { overriddenScopes } : {})
    };
  }

  for (const entry of scopes) {
    const disabledMatch = findLastMatch(entry.variables, key, false);
    if (disabledMatch) {
      return {
        key,
        found: true,
        enabled: false,
        value: disabledMatch.value,
        secret: disabledMatch.secret,
        scope: entry.scope,
        scopeName: entry.scopeName,
        variableId: disabledMatch.id
      };
    }
  }

  return { key, found: false, enabled: false, value: "", secret: false };
}

function upsertVariable(
  list: Variable[],
  params: { key: string; value: string; variableId?: string; secret?: boolean; createId: () => string }
): Variable[] {
  let targetIndex = params.variableId ? list.findIndex(v => v.id === params.variableId) : -1;
  if (targetIndex === -1) {
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i].key === params.key) {
        targetIndex = i;
        break;
      }
    }
  }
  if (targetIndex >= 0) {
    return list.map((item, idx) =>
      idx === targetIndex
        ? { ...item, value: params.value, enabled: true, ...(params.secret !== undefined ? { secret: params.secret } : {}) }
        : item
    );
  }
  return [
    ...list,
    {
      id: params.createId(),
      key: params.key,
      value: params.value,
      secret: params.secret ?? false,
      enabled: true
    }
  ];
}

/** Updates an existing variable or inserts a new one in the specified scope. */
export function applyVariableEdit(
  state: State,
  params: {
    key: string;
    value: string;
    scope: VariableScope;
    collectionId?: string;
    variableId?: string;
    secret?: boolean;
    createId: () => string;
  }
): State {
  if (params.scope === "environment" && state.activeEnvironmentId) {
    return {
      ...state,
      environments: state.environments.map(env =>
        env.id === state.activeEnvironmentId
          ? { ...env, variables: upsertVariable(env.variables, params) }
          : env
      )
    };
  }
  if (params.scope === "collection" && params.collectionId) {
    return {
      ...state,
      collections: state.collections.map(col =>
        col.id === params.collectionId
          ? { ...col, variables: upsertVariable(col.variables, params) }
          : col
      )
    };
  }
  return {
    ...state,
    globals: upsertVariable(state.globals, params)
  };
}

/** Returns a human-readable Portuguese label for a variable scope. */
export function scopeLabel(scope: VariableScope, scopeName?: string): string {
  if (scope === "environment") return scopeName ? `Ambiente: ${scopeName}` : "Ambiente";
  if (scope === "collection") return scopeName ? `Collection: ${scopeName}` : "Collection";
  return "Global";
}
