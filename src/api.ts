import type { Attachment, Entry, ResponseData, State } from "../server/types";

const fragment = window.location.hash.slice(1);
if (fragment) {
  localStorage.setItem("postwoman-token", fragment);
  history.replaceState(null, "", window.location.pathname);
}
const token = localStorage.getItem("postwoman-token") || sessionStorage.getItem("postwoman-token") || sessionStorage.getItem("postgirl-token") || "";

async function request<T>(path: string, data?: unknown): Promise<T> {
  if (!token) throw new Error("Sessão não encontrada. Abra o endereço exibido na janela do Postwoman.");
  const response = await fetch(`/api/${path}`, {
    method: data === undefined ? "GET" : "POST",
    headers: { Authorization: `Bearer ${token}`, ...(data === undefined ? {} : { "Content-Type": "application/json" }) },
    body: data === undefined ? undefined : JSON.stringify(data),
    cache: "no-store"
  });
  const result: unknown = await response.json();
  if (!response.ok) {
    const error = result && typeof result === "object" && "error" in result ? String(result.error) : `Erro HTTP ${response.status}`;
    throw new Error(error);
  }
  return result as T;
}

function toBase64(file: File): Promise<string> {
  if (file.size > 10 * 1024 * 1024) return Promise.reject(new Error(`Arquivo ${file.name} excede o limite de 10 MB.`));
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Não foi possível ler o arquivo ${file.name}.`));
    reader.onload = () => {
      if (typeof reader.result !== "string") { reject(new Error("Não foi possível ler o arquivo.")); return; }
      resolve(reader.result.slice(reader.result.indexOf(",") + 1));
    };
    reader.readAsDataURL(file);
  });
}

export const api = {
  read: () => request<State>("state"),
  save: (state: State) => request<{ ok: boolean }>("state", { state }),
  importFile: async (file: File) => {
    if (file.size > 10 * 1024 * 1024) throw new Error("Arquivo de importação excede o limite de 10 MB.");
    return request<{ state: State; warnings: string[] }>("import", { content: await file.text() });
  },
  importCollectionText: (content: string) => {
    if (!content.trim()) throw new Error("Cole o JSON de uma collection Postman.");
    if (new Blob([content]).size > 10 * 1024 * 1024) throw new Error("O JSON excede o limite de 10 MB.");
    return request<{ state: State; warnings: string[] }>("import", { content, collectionOnly: true });
  },
  send: async (id: string, fields: Entry[], files: Record<string, File>) => {
    const attachments: Record<string, Attachment> = {};
    for (const field of fields.filter(field => field.file && field.enabled && field.key)) {
      const file = files[field.id];
      if (!file) throw new Error(`Selecione novamente o arquivo de form-data: ${field.key}`);
      attachments[field.id] = { name: file.name, data: await toBase64(file) };
    }
    return request<ResponseData>("send", { id, attachments });
  },
  oauthToken: (id: string, scope?: "collection") => request<State>("oauth", { id, scope }),
  clientConnect: (clientId: string) => request<{ ok: boolean; clients: number }>("client/connect", { clientId }),
  clientDisconnect: (clientId: string) => {
    if (!token) return;
    try {
      void fetch("/api/client/disconnect", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ clientId }),
        keepalive: true,
        cache: "no-store"
      }).catch(() => {});
    } catch {
      /* ignore during page teardown */
    }
  }
};
