export const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const;

const METHOD_CLASSES: Record<string, string> = {
  GET: "method-get",
  POST: "method-post",
  PUT: "method-put",
  PATCH: "method-patch",
  DELETE: "method-delete",
  HEAD: "method-head",
  OPTIONS: "method-options",
};

/** Returns the CSS class name corresponding to an HTTP method. */
export function methodClass(method: string): string {
  const normalized = method.trim().toUpperCase();
  return METHOD_CLASSES[normalized] ?? "method-other";
}
