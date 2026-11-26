import type { RequestItem } from "../server/types";

/** Creates a deep clone of a request with fresh unique IDs for the request and all entry rows. */
export function duplicateRequest(source: RequestItem, makeId: () => string): RequestItem {
  const copy = structuredClone(source);
  copy.id = makeId();
  copy.name = `${source.name.trim() || "Sem nome"} (cópia)`;
  copy.params = copy.params.map(entry => ({ ...entry, id: makeId() }));
  copy.headers = copy.headers.map(entry => ({ ...entry, id: makeId() }));
  copy.form = copy.form.map(entry => ({ ...entry, id: makeId() }));
  return copy;
}

/** Inserts a duplicated request immediately after its source request without mutating the input list. */
export function insertDuplicateRequest(requests: RequestItem[], sourceId: string, duplicate: RequestItem): RequestItem[] {
  const index = requests.findIndex(request => request.id === sourceId);
  if (index === -1) return [...requests, duplicate];
  return [...requests.slice(0, index + 1), duplicate, ...requests.slice(index + 1)];
}
