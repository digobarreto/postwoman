export function formatResponseBody(body: string): string {
  try {
    JSON.parse(body);
  } catch (error) {
    if (error instanceof SyntaxError) return body;
    throw error;
  }

  const tokens = /"(?:\\.|[^"\\])*"|[{}\[\],:]|[^\s{}\[\],:"]+/g;
  const parts: string[] = [];
  const containers: boolean[] = [];
  let depth = 0;
  let size = 0;
  const add = (value: string) => { size += value.length; parts.push(value); };
  for (const match of body.matchAll(tokens)) {
    const token = match[0];
    if (token === "{" || token === "[") {
      let next = match.index + 1;
      while (next < body.length && /[ \t\r\n]/.test(body[next])) next++;
      const nonempty = body[next] !== (token === "{" ? "}" : "]");
      containers.push(nonempty);
      add(token);
      if (nonempty) { depth++; add(`\n${"  ".repeat(depth)}`); }
    } else if (token === "}" || token === "]") {
      if (containers.pop()) { depth--; add(`\n${"  ".repeat(depth)}`); }
      add(token);
    } else if (token === ",") add(`,\n${"  ".repeat(depth)}`);
    else if (token === ":") add(": ");
    else add(token);
    if (depth > 100 || size > 20 * 1024 * 1024) return body;
  }
  return parts.join("");
}
