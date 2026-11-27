import React, { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { Auth, Collection, Entry, RequestAuth, RequestItem, ResponseData, State, Variable } from "../server/types";
import { newAuth } from "../server/auth";
import { api } from "./api";
import { buildFolderTree, folderPaths, type FolderTree } from "./folder-tree";
import { formatResponseBody } from "./response";
import { HTTP_METHODS, methodClass } from "./method";
import { closeWorkspaceTabs, openWorkspaceTab, tabKey, type CollectionSubTab, type WorkspaceTab } from "./workspace-tabs";
import { duplicateRequest, insertDuplicateRequest } from "./request-actions";
import { summarizeCollection } from "./collection-overview";
import {
  clampEditorHeight,
  clampSidebarWidth,
  DEFAULT_EDITOR_HEIGHT,
  DEFAULT_SIDEBAR_WIDTH,
  EDITOR_HEIGHT_STORAGE_KEY,
  MAX_EDITOR_HEIGHT,
  MAX_SIDEBAR_WIDTH,
  MIN_EDITOR_HEIGHT,
  MIN_SIDEBAR_WIDTH,
  SIDEBAR_WIDTH_STORAGE_KEY
} from "./layout-resize";
import { applyVariableEdit, resolveVariableInfo, type VariableScope } from "./variables";
import { VariableHoverContext, VariableInput, VariablePopover, VariableText, VariableTextarea } from "./variable-fields";
import "./style.css";

const id = () => crypto.randomUUID();
const folderKey = (collectionId: string, folder: string) => JSON.stringify([collectionId, folder]);
const newRequest = (collectionId: string): RequestItem => ({ id: id(), name: "Nova requisição", collectionId, folder: "", method: "GET", url: "", params: [], headers: [], bodyType: "none", body: "", form: [], auth: { ...newAuth(), type: "inherit" } });
type EditorTab = "params" | "body" | "headers" | "auth";
type Theme = "light" | "dark";
type AutoSaveStatus = "idle" | "saving" | "saved" | "error";
type InstallEvent = Event & { prompt(): Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };

const THEME_STORAGE_KEY = "postwoman-theme";
function readInitialTheme(): Theme {
  try {
    return localStorage.getItem(THEME_STORAGE_KEY) === "dark" ? "dark" : "light";
  } catch {
    return "light";
  }
}
function applyTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "dark" ? "#131620" : "#ffffff");
}

function Rows<T extends Entry | Variable>({ rows, onChange, secrets = false, enableVariableHover = false }: { rows: T[]; onChange: (rows: T[]) => void; secrets?: boolean; enableVariableHover?: boolean }) {
  const update = (index: number, patch: Partial<T>) => onChange(rows.map((row, i) => i === index ? { ...row, ...patch } : row));
  const KeyInput = enableVariableHover ? VariableInput : "input";
  return <div className="rows">
    {rows.map((row, i) => {
      const isSecret = "secret" in row && row.secret;
      const ValueInput = enableVariableHover && !isSecret ? VariableInput : "input";
      return <div className="row" key={row.id}>
        <input aria-label="Ativo" type="checkbox" checked={row.enabled} onChange={e => update(i, { enabled: e.target.checked } as Partial<T>)} />
        <KeyInput placeholder="Chave" value={row.key} onChange={e => update(i, { key: e.target.value } as Partial<T>)} />
        <ValueInput placeholder="Valor" type={isSecret ? "password" : "text"} value={row.value} onChange={e => update(i, { value: e.target.value } as Partial<T>)} />
        {secrets && "secret" in row && <label><input type="checkbox" checked={row.secret} onChange={e => onChange(rows.map((item, n) => n === i ? { ...item, secret: e.target.checked } : item))} /> Segredo</label>}
        <button onClick={() => onChange(rows.filter((_, n) => n !== i))}>Remover</button>
      </div>;
    })}
    <button onClick={() => onChange([...rows, { id: id(), key: "", value: "", enabled: true, ...(secrets ? { secret: false } : {}) } as T])}>+ Adicionar</button>
  </div>;
}

function AuthFields({ auth, onChange, onToken, busy, allowInherit = false, readOnly = false }: { auth: RequestAuth; onChange: (auth: RequestAuth) => void; onToken?: () => void; busy: boolean; allowInherit?: boolean; readOnly?: boolean }) {
  const update = (patch: Partial<RequestAuth>) => onChange({ ...auth, ...patch });
  return <fieldset className="auth-fields" disabled={readOnly}>
    <select aria-label={readOnly ? "Autenticação herdada" : "Tipo de autenticação"} value={auth.type} onChange={e => update({ type: e.target.value as RequestAuth["type"] })}>
      {allowInherit && <option value="inherit">Herdar da collection</option>}
      <option value="none">Nenhuma</option><option value="basic">Basic Auth</option><option value="bearer">Bearer Token</option><option value="apikey">API Key</option><option value="oauth2">OAuth 2.0</option>
      {auth.type === "unsupported" && <option value="unsupported" disabled>Não suportada: {auth.unsupportedType}</option>}
    </select>
    {auth.type === "unsupported" && <p>Esta autenticação não é suportada. Selecione outra antes de enviar.</p>}
    {auth.type === "basic" && <div className="row"><VariableInput aria-label="Usuário" placeholder="Usuário" value={auth.username} onChange={e => update({ username: e.target.value })} /><input aria-label="Senha" type="password" placeholder="Senha" value={auth.password} onChange={e => update({ password: e.target.value })} /></div>}
    {auth.type === "bearer" && <input aria-label="Token" type="password" placeholder="Token" value={auth.token} onChange={e => update({ token: e.target.value })} />}
    {auth.type === "apikey" && <div className="row"><VariableInput placeholder="Chave" value={auth.key} onChange={e => update({ key: e.target.value })} /><input type="password" placeholder="Valor" value={auth.value} onChange={e => update({ value: e.target.value })} /><select value={auth.location} onChange={e => update({ location: e.target.value as Auth["location"] })}><option value="header">Header</option><option value="query">Query</option></select></div>}
    {auth.type === "oauth2" && <div className="oauth">
      <div className="row"><select aria-label="Fluxo OAuth" value={auth.oauthFlow} onChange={e => update({ oauthFlow: e.target.value as Auth["oauthFlow"] })}><option value="client_credentials">Client Credentials</option><option value="authorization_code">Authorization Code + PKCE</option><option value="password">Password Credentials</option></select>
      <VariableInput placeholder="Client ID" value={auth.clientId} onChange={e => update({ clientId: e.target.value })} /><input type="password" placeholder="Client secret (opcional)" value={auth.clientSecret} onChange={e => update({ clientSecret: e.target.value })} /></div>
      {auth.oauthFlow === "authorization_code" && <VariableInput placeholder="URL de autorização" value={auth.authorizationUrl} onChange={e => update({ authorizationUrl: e.target.value })} />}
      {auth.oauthFlow === "password" && <div className="row"><VariableInput aria-label="Usuário OAuth" placeholder="Usuário" value={auth.username} onChange={e => update({ username: e.target.value })} /><input aria-label="Senha OAuth" type="password" placeholder="Senha" value={auth.password} onChange={e => update({ password: e.target.value })} /></div>}
      <label>Autenticação do cliente <select aria-label="Autenticação do cliente OAuth" value={auth.oauthClientAuthentication ?? "body"} onChange={e => update({ oauthClientAuthentication: e.target.value as NonNullable<Auth["oauthClientAuthentication"]> })}><option value="body">No corpo</option><option value="header">Basic no cabeçalho</option></select></label>
      <div className="row"><VariableInput placeholder="URL do token" value={auth.tokenUrl} onChange={e => update({ tokenUrl: e.target.value })} /><VariableInput placeholder="Escopo (opcional)" value={auth.scope} onChange={e => update({ scope: e.target.value })} /></div>
      <label><input type="checkbox" checked={auth.oauthAutoToken ?? (auth.oauthFlow !== "authorization_code")} onChange={e => update({ oauthAutoToken: e.target.checked })} /> Obter token automaticamente ao enviar, quando ausente ou expirado</label>
      <div className="row"><input type="password" placeholder="Token de acesso" value={auth.token} onChange={e => update({ token: e.target.value, oauthExpiresAt: undefined, oauthTokenContext: undefined })} />{onToken && <button disabled={busy} onClick={onToken}>Obter token</button>}</div>
      {auth.oauthFlow === "authorization_code" && <p>Configure no provedor o callback localhost com porta dinâmica. A autorização expira em 2 minutos.</p>}
    </div>}
  </fieldset>;
}

function App() {
  const [state, setState] = useState<State | null>(null);
  const [openTabs, setOpenTabs] = useState<WorkspaceTab[]>([]);
  const [activeTabKey, setActiveTabKey] = useState("");
  const [tab, setTab] = useState<"requisição" | "variáveis" | "histórico" | "configurações">("requisição");
  const [theme, setTheme] = useState<Theme>(readInitialTheme);
  const [responses, setResponses] = useState<Record<string, ResponseData>>({});
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [folderDrafts, setFolderDrafts] = useState<Record<string, string>>({});
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pastedJson, setPastedJson] = useState("");
  const [collapsedCollections, setCollapsedCollections] = useState<Set<string>>(() => new Set());
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(() => new Set());
  const [files, setFiles] = useState<Record<string, File>>({});
  const [editorTabs, setEditorTabs] = useState<Record<string, EditorTab>>({});
  const [collectionTabs, setCollectionTabs] = useState<Record<string, CollectionSubTab>>({});
  const [installPrompt, setInstallPrompt] = useState<InstallEvent | null>(null);
  const [openMenu, setOpenMenu] = useState<{ kind: "collection" | "request"; id: string } | null>(null);
  const [deleteCollectionId, setDeleteCollectionId] = useState<string | null>(null);
  const [deleteRequestId, setDeleteRequestId] = useState<string | null>(null);
  const [authSaveStatus, setAuthSaveStatus] = useState<AutoSaveStatus>("idle");
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    try {
      const raw = localStorage.getItem(SIDEBAR_WIDTH_STORAGE_KEY);
      return raw ? clampSidebarWidth(Number(raw), typeof window !== "undefined" ? window.innerWidth : undefined) : DEFAULT_SIDEBAR_WIDTH;
    } catch {
      return DEFAULT_SIDEBAR_WIDTH;
    }
  });
  const [editorHeight, setEditorHeight] = useState<number>(() => {
    try {
      const raw = localStorage.getItem(EDITOR_HEIGHT_STORAGE_KEY);
      return raw ? clampEditorHeight(Number(raw)) : DEFAULT_EDITOR_HEIGHT;
    } catch {
      return DEFAULT_EDITOR_HEIGHT;
    }
  });
  const [resizing, setResizing] = useState<"col" | "row" | null>(null);
  const [hoveredVar, setHoveredVar] = useState<{ key: string; rect: DOMRect } | null>(null);
  const [editingVar, setEditingVar] = useState(false);

  const latestStateRef = useRef<State | null>(null);
  const authAutoSaveTimerRef = useRef<number | null>(null);
  const authSaveInFlightRef = useRef<Promise<void> | null>(null);
  const authSaveDirtyRef = useRef(false);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const hoverCloseTimerRef = useRef<number | null>(null);
  const hoverActiveRef = useRef(false);
  const editingVarRef = useRef(false);
  editingVarRef.current = editingVar;
  latestStateRef.current = state;

  const activeWorkspaceTab = openTabs.find(t => tabKey(t) === activeTabKey) ?? null;
  const selected = activeWorkspaceTab?.kind === "request" ? activeWorkspaceTab.id : "";
  const activeCollectionId = activeWorkspaceTab?.kind === "collection" ? activeWorkspaceTab.collectionId : "";
  const currentCollectionId = state?.requests.find(r => r.id === selected)?.collectionId ?? (activeCollectionId || undefined);
  const response = responses[selected] ?? null;
  const editorTab = editorTabs[selected] ?? "params";
  const formattedResponse = useMemo(() => response ? formatResponseBody(response.body) : "", [response]);

  const clearHoverCloseTimer = () => {
    if (hoverCloseTimerRef.current !== null) {
      window.clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
  };

  const scheduleHoverClose = () => {
    if (editingVarRef.current) return;
    clearHoverCloseTimer();
    hoverCloseTimerRef.current = window.setTimeout(() => {
      if (!hoverActiveRef.current && !editingVarRef.current) {
        setHoveredVar(null);
      }
    }, 220);
  };

  const variableHoverCtx = useMemo(() => ({
    resolve: (key: string) =>
      latestStateRef.current
        ? resolveVariableInfo(key, latestStateRef.current, currentCollectionId)
        : { key, found: false, enabled: false, value: "", secret: false },
    onTokenHover: (key: string, rect: DOMRect) => {
      hoverActiveRef.current = true;
      clearHoverCloseTimer();
      if (editingVarRef.current) return;
      setHoveredVar(current => {
        if (current && current.key === key && Math.abs(current.rect.left - rect.left) < 2 && Math.abs(current.rect.top - rect.top) < 2) {
          return current;
        }
        return { key, rect };
      });
    },
    onTokenLeave: () => {
      hoverActiveRef.current = false;
      scheduleHoverClose();
    }
  }), [state, currentCollectionId]);

  useEffect(() => {
    applyTheme(theme);
    try { localStorage.setItem(THEME_STORAGE_KEY, theme); } catch { /* ignore */ }
  }, [theme]);

  useEffect(() => {
    try { localStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(sidebarWidth)); } catch { /* ignore */ }
  }, [sidebarWidth]);

  useEffect(() => {
    try { localStorage.setItem(EDITOR_HEIGHT_STORAGE_KEY, String(editorHeight)); } catch { /* ignore */ }
  }, [editorHeight]);

  useEffect(() => {
    const onResize = () => setSidebarWidth(current => clampSidebarWidth(current, window.innerWidth));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    if (!hoveredVar) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setEditingVar(false);
        setHoveredVar(null);
      }
    };
    const onMouseDown = (event: MouseEvent) => {
      if (event.target instanceof Element && event.target.closest(".var-popover")) return;
      setEditingVar(false);
      setHoveredVar(null);
    };
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onMouseDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onMouseDown);
    };
  }, [hoveredVar]);

  useEffect(() => {
    api.read().then(initial => {
      setCollapsedCollections(new Set(initial.collections.map(collection => collection.id)));
      setState(initial);
    }).catch(e => setMessage(String(e)));
  }, []);

  useEffect(() => {
    const handler = (event: Event) => { event.preventDefault(); setInstallPrompt(event as InstallEvent); };
    window.addEventListener("beforeinstallprompt", handler);
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(error => setMessage(`Não foi possível preparar a instalação: ${String(error)}`));
    }
    return () => window.removeEventListener("beforeinstallprompt", handler);
  }, []);

  useEffect(() => {
    const clientId = id();
    let disconnected = false;
    const connect = () => {
      disconnected = false;
      void api.clientConnect(clientId).catch(() => {});
    };
    const disconnect = () => {
      if (disconnected) return;
      disconnected = true;
      api.clientDisconnect(clientId);
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) connect();
    };
    connect();
    window.addEventListener("pagehide", disconnect);
    window.addEventListener("unload", disconnect);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      window.removeEventListener("pagehide", disconnect);
      window.removeEventListener("unload", disconnect);
      window.removeEventListener("pageshow", onPageShow);
      disconnect();
    };
  }, []);

  useEffect(() => {
    if (openMenu === null) return;
    const onPointerDown = (event: MouseEvent) => {
      if (event.target instanceof Element && event.target.closest(".collection-menu, .request-menu")) return;
      setOpenMenu(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpenMenu(null);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [openMenu]);

  useEffect(() => {
    if (deleteCollectionId === null && deleteRequestId === null) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setDeleteCollectionId(null);
        setDeleteRequestId(null);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [deleteCollectionId, deleteRequestId]);

  useEffect(() => () => {
    if (authAutoSaveTimerRef.current !== null) window.clearTimeout(authAutoSaveTimerRef.current);
    clearHoverCloseTimer();
    dragCleanupRef.current?.();
  }, []);

  if (!state) return <main>{message || "Carregando..."}</main>;

  const startSidebarResize = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    dragCleanupRef.current?.();
    const startX = event.clientX;
    const startWidth = sidebarWidth;
    setResizing("col");
    const onMove = (moveEvent: PointerEvent) => {
      setSidebarWidth(clampSidebarWidth(startWidth + (startX - moveEvent.clientX), window.innerWidth));
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      dragCleanupRef.current = null;
      setResizing(null);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    dragCleanupRef.current = onUp;
  };

  const startPanelResize = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    dragCleanupRef.current?.();
    const startY = event.clientY;
    const startHeight = editorHeight;
    setResizing("row");
    const onMove = (moveEvent: PointerEvent) => {
      setEditorHeight(clampEditorHeight(startHeight + (moveEvent.clientY - startY)));
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      dragCleanupRef.current = null;
      setResizing(null);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    dragCleanupRef.current = onUp;
  };

  const item = state.requests.find(r => r.id === selected);
  const activeCollection = state.collections.find(c => c.id === activeCollectionId);
  const collection = state.collections.find(c => c.id === (item?.collectionId ?? activeCollectionId));
  const collectionSubTab: CollectionSubTab = collectionTabs[activeCollectionId] ?? "overview";
  const activeEnvironment = state.environments.find(e => e.id === state.activeEnvironmentId);
  const collectionToDelete = state.collections.find(c => c.id === deleteCollectionId) ?? null;
  const deleteCollectionRequestCount = collectionToDelete ? state.requests.filter(r => r.collectionId === collectionToDelete.id).length : 0;
  const requestToDelete = state.requests.find(r => r.id === deleteRequestId) ?? null;

  const cancelPendingAuthAutoSave = () => {
    if (authAutoSaveTimerRef.current !== null) {
      window.clearTimeout(authAutoSaveTimerRef.current);
      authAutoSaveTimerRef.current = null;
    }
    authSaveDirtyRef.current = false;
  };
  const waitForInFlightAuthSave = async () => {
    if (authSaveInFlightRef.current) await authSaveInFlightRef.current;
  };
  const flushAuthAutoSave = async () => {
    authAutoSaveTimerRef.current = null;
    if (authSaveInFlightRef.current) return;
    while (authSaveDirtyRef.current && latestStateRef.current) {
      const snapshot = latestStateRef.current;
      authSaveDirtyRef.current = false;
      const saving = api.save(snapshot);
      authSaveInFlightRef.current = saving.then(() => undefined, () => undefined);
      try {
        await saving;
        if (!authSaveDirtyRef.current) setAuthSaveStatus("saved");
      } catch (error) {
        setAuthSaveStatus("error");
        setMessage(error instanceof Error ? error.message : String(error));
        break;
      } finally {
        authSaveInFlightRef.current = null;
      }
    }
  };
  const scheduleAuthAutoSave = (nextState: State) => {
    latestStateRef.current = nextState;
    setState(nextState);
    authSaveDirtyRef.current = true;
    setAuthSaveStatus("saving");
    if (authAutoSaveTimerRef.current !== null) window.clearTimeout(authAutoSaveTimerRef.current);
    authAutoSaveTimerRef.current = window.setTimeout(() => { void flushAuthAutoSave(); }, 600);
  };

  const openTab = (target: WorkspaceTab) => {
    const result = openWorkspaceTab(openTabs, target);
    setOpenTabs(result.tabs);
    setActiveTabKey(result.activeKey);
    setTab("requisição");
  };
  const openRequest = (requestId: string) => openTab({ kind: "request", id: requestId });
  const openCollectionTab = (collectionId: string, subTab: CollectionSubTab = "overview") => {
    setCollectionTabs(current => ({ ...current, [collectionId]: subTab }));
    openTab({ kind: "collection", collectionId });
  };
  const closeTabs = (keys: string[]) => {
    const result = closeWorkspaceTabs(openTabs, activeTabKey, keys);
    const closedRequests = new Set(keys.filter(key => key.startsWith("request:")).map(key => key.slice("request:".length)));
    const closedCollections = new Set(keys.filter(key => key.startsWith("collection:")).map(key => key.slice("collection:".length)));
    setOpenTabs(result.tabs);
    setActiveTabKey(result.activeKey);
    if (closedRequests.size > 0) {
      setResponses(current => Object.fromEntries(Object.entries(current).filter(([requestId]) => !closedRequests.has(requestId))));
      setEditorTabs(current => Object.fromEntries(Object.entries(current).filter(([requestId]) => !closedRequests.has(requestId))));
    }
    if (closedCollections.size > 0) {
      setCollectionTabs(current => Object.fromEntries(Object.entries(current).filter(([collectionId]) => !closedCollections.has(collectionId))));
    }
  };
  const closeRequests = (requestIds: string[]) => closeTabs(requestIds.map(requestId => `request:${requestId}`));

  const updateRequest = (patch: Partial<RequestItem>) => setState({ ...state, requests: state.requests.map(r => r.id === selected ? { ...r, ...patch } : r) });
  const action = async (fn: () => Promise<void>) => {
    setBusy(true); setMessage("");
    try { await fn(); } catch (error) { setMessage(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  };
  const save = () => action(async () => {
    cancelPendingAuthAutoSave();
    await waitForInFlightAuthSave();
    await api.save(latestStateRef.current ?? state);
    setAuthSaveStatus("saved");
    setMessage("Alterações salvas.");
  });
  const send = () => {
    setSending(true);
    setResponses(current => { const next = { ...current }; delete next[selected]; return next; });
    void action(async () => {
      cancelPendingAuthAutoSave();
      await waitForInFlightAuthSave();
      await api.save(latestStateRef.current ?? state);
      let result: ResponseData;
      try {
        result = await api.send(selected, item?.bodyType === "formdata" ? item.form : [], files);
      } catch (error) {
        try { setState(await api.read()); } catch (readError) { throw new Error(`${String(error)}. Não foi possível atualizar o estado: ${String(readError)}`); }
        throw error;
      }
      setResponses(current => ({ ...current, [selected]: result }));
      setState(await api.read());
    }).finally(() => setSending(false));
  };
  const importFile = (file: File) => action(async () => {
    cancelPendingAuthAutoSave();
    await waitForInFlightAuthSave();
    await api.save(latestStateRef.current ?? state);
    const result = await api.importFile(file);
    setState(result.state); setMessage(result.warnings.length ? `Importado com avisos:\n${result.warnings.join("\n")}` : "Importação concluída.");
  });
  const importPasted = () => action(async () => {
    if (!pastedJson.trim()) throw new Error("Cole o JSON de uma collection Postman.");
    cancelPendingAuthAutoSave();
    await waitForInFlightAuthSave();
    await api.save(latestStateRef.current ?? state);
    const result = await api.importCollectionText(pastedJson);
    setState(result.state);
    setPastedJson("");
    setPasteOpen(false);
    setMessage(result.warnings.length ? `Importado com avisos:\n${result.warnings.join("\n")}` : "Importação concluída.");
  });

  const createRequestInCollection = (collectionId: string) => {
    const r = newRequest(collectionId);
    setState({ ...state, requests: [...state.requests, r] });
    setCollapsedCollections(current => {
      if (!current.has(collectionId)) return current;
      const next = new Set(current);
      next.delete(collectionId);
      return next;
    });
    setOpenMenu(null);
    openRequest(r.id);
  };

  const addFolderToCollection = (c: Collection) => {
    const name = (folderDrafts[c.id] ?? "").trim().split("/").map(x => x.trim()).join(" / ");
    if (!name) return;
    if (folderPaths(buildFolderTree(c.folders, state.requests.filter(r => r.collectionId === c.id))).includes(name) || name.split(" / ").some(x => !x)) {
      setMessage("Nome de pasta inválido ou já existente.");
      return;
    }
    setState({ ...state, collections: state.collections.map(x => x.id === c.id ? { ...x, folders: [...x.folders, name] } : x) });
    setCollapsedCollections(current => {
      if (!current.has(c.id)) return current;
      const next = new Set(current);
      next.delete(c.id);
      return next;
    });
    setFolderDrafts({ ...folderDrafts, [c.id]: "" });
    setOpenMenu(null);
  };

  const confirmDeleteCollection = () => {
    if (!collectionToDelete) return;
    const keysToClose = [
      ...state.requests.filter(r => r.collectionId === collectionToDelete.id).map(r => `request:${r.id}`),
      `collection:${collectionToDelete.id}`
    ];
    closeTabs(keysToClose);
    const nextState = {
      ...state,
      collections: state.collections.filter(x => x.id !== collectionToDelete.id),
      requests: state.requests.filter(x => x.collectionId !== collectionToDelete.id)
    };
    latestStateRef.current = nextState;
    setState(nextState);
    setDeleteCollectionId(null);
  };

  const handleDuplicateRequest = (source: RequestItem) => {
    const copy = duplicateRequest(source, id);
    const copiedFiles: Record<string, File> = {};
    source.form.forEach((field, index) => {
      const file = files[field.id];
      const copiedField = copy.form[index];
      if (file && copiedField) copiedFiles[copiedField.id] = file;
    });
    if (Object.keys(copiedFiles).length > 0) {
      setFiles(current => ({ ...current, ...copiedFiles }));
    }
    const nextState = { ...state, requests: insertDuplicateRequest(state.requests, source.id, copy) };
    latestStateRef.current = nextState;
    setState(nextState);
    setOpenMenu(null);
    openRequest(copy.id);
  };

  const confirmDeleteRequest = () => {
    if (!requestToDelete) return;
    closeRequests([requestToDelete.id]);
    const removedFieldIds = new Set(requestToDelete.form.map(field => field.id));
    if (removedFieldIds.size > 0) {
      setFiles(current => Object.fromEntries(Object.entries(current).filter(([fieldId]) => !removedFieldIds.has(fieldId))));
    }
    const nextState = { ...state, requests: state.requests.filter(r => r.id !== requestToDelete.id) };
    latestStateRef.current = nextState;
    setState(nextState);
    setDeleteRequestId(null);
  };

  const renderAuthSaveStatus = () => {
    if (authSaveStatus === "saving") return <span className="autosave-status saving" role="status">Salvando automaticamente...</span>;
    if (authSaveStatus === "saved") return <span className="autosave-status saved" role="status">Salvo automaticamente</span>;
    if (authSaveStatus === "error") return <span className="autosave-status error" role="status">Erro ao salvar</span>;
    return null;
  };

  const renderTree = (c: Collection, tree: FolderTree): React.ReactNode => <>
    {tree.folders.map(folder => {
      const key = folderKey(c.id, folder.path);
      const expanded = expandedFolders.has(key);
      const contentId = `folder-${encodeURIComponent(key)}`;
      return <div className="folder-node" key={folder.path}>
        <div className="folder-heading">
          <button type="button" className="folder-toggle" aria-expanded={expanded} aria-controls={contentId} aria-label={`${expanded ? "Recolher" : "Expandir"} pasta ${folder.path}`} onClick={() => setExpandedFolders(current => {
            const next = new Set(current);
            if (next.has(key)) next.delete(key); else next.add(key);
            return next;
          })}><svg className="folder-chevron" aria-hidden="true" viewBox="0 0 16 16"><path d="m6 3.5 4.5 4.5L6 12.5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg>
          <svg className="folder-icon" aria-hidden="true" viewBox="0 0 16 16"><path d="M1.5 3.5h5l1.5 1.7h6.5v7.3h-13z" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" /></svg><span>{folder.name}</span></button>
          <details className="folder-menu"><summary aria-label={`Opções da pasta ${folder.path}`}>⋯</summary><div className="folder-menu-content">
            <button onClick={() => { const r = { ...newRequest(c.id), folder: folder.path }; setState({ ...state, requests: [...state.requests, r] }); setExpandedFolders(current => new Set(current).add(key)); openRequest(r.id); }}>+ Requisição nesta pasta</button>
            <label>Renomear ou mover pasta<input aria-label={`Nome da pasta ${folder.path}`} value={folderDrafts[key] ?? folder.path} onChange={e => setFolderDrafts({ ...folderDrafts, [key]: e.target.value })} /></label>
            <div className="actions"><button aria-label={`Renomear ${folder.path}`} onClick={() => {
              const value = (folderDrafts[key] ?? folder.path).trim().split("/").map(x => x.trim()).join(" / ");
              if (!value || value === folder.path) return;
              const allPaths = folderPaths(buildFolderTree(c.folders, state.requests.filter(r => r.collectionId === c.id)));
              const within = (f: string) => f === folder.path || f.startsWith(`${folder.path} / `);
              const affected = allPaths.filter(within);
              const rename = (f: string) => within(f) ? value + f.slice(folder.path.length) : f;
              if (value.split(" / ").some(x => !x) || value.startsWith(`${folder.path} / `) || affected.some(f => allPaths.includes(rename(f)) && !within(rename(f)))) { setMessage("Nome de pasta inválido ou já existente."); return; }
              setState({ ...state, collections: state.collections.map(x => x.id === c.id ? { ...x, folders: x.folders.map(rename) } : x), requests: state.requests.map(r => r.collectionId === c.id ? { ...r, folder: rename(r.folder) } : r) });
              setExpandedFolders(current => {
                const next = new Set(current);
                for (const oldPath of affected) {
                  const oldKey = folderKey(c.id, oldPath);
                  if (next.delete(oldKey)) next.add(folderKey(c.id, rename(oldPath)));
                }
                return next;
              });
              setFolderDrafts(current => {
                const next = { ...current };
                for (const oldPath of affected) delete next[folderKey(c.id, oldPath)];
                return next;
              });
            }}>Renomear</button><button aria-label={`Excluir ${folder.path}`} onClick={() => {
              if (confirm("Excluir esta pasta, subpastas e requisições?")) {
                const within = (f: string) => f === folder.path || f.startsWith(`${folder.path} / `);
                const affected = folderPaths(buildFolderTree(c.folders, state.requests.filter(r => r.collectionId === c.id))).filter(within);
                const deletedRequests = state.requests.filter(r => r.collectionId === c.id && within(r.folder)).map(r => r.id);
                setState({ ...state, collections: state.collections.map(x => x.id === c.id ? { ...x, folders: x.folders.filter(f => !within(f)) } : x), requests: state.requests.filter(r => r.collectionId !== c.id || !within(r.folder)) });
                setExpandedFolders(current => { const next = new Set(current); for (const oldPath of affected) next.delete(folderKey(c.id, oldPath)); return next; });
                setFolderDrafts(current => { const next = { ...current }; for (const oldPath of affected) delete next[folderKey(c.id, oldPath)]; return next; });
                closeRequests(deletedRequests);
              }
            }}>Excluir</button></div>
          </div></details>
        </div>
        <div id={contentId} className="folder-children" hidden={!expanded}>{renderTree(c, folder)}</div>
      </div>;
    })}
    {tree.requests.map(r => {
      const menuOpen = openMenu?.kind === "request" && openMenu.id === r.id;
      return <div className="request-item" key={r.id}>
        <button className={`request-link ${tab === "requisição" && selected === r.id ? "selected" : ""}`} onClick={() => openRequest(r.id)}><strong className={methodClass(r.method)}>{r.method}</strong> {r.name}</button>
        <div className="request-menu">
          <button
            type="button"
            className="request-action-button"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-label={`Opções da requisição ${r.name || "sem nome"}`}
            title="Opções da requisição"
            onClick={() => setOpenMenu(current => current?.kind === "request" && current.id === r.id ? null : { kind: "request", id: r.id })}
          >
            <svg aria-hidden="true" viewBox="0 0 16 16" width="14" height="14">
              <circle cx="8" cy="3.5" r="1.35" fill="currentColor" />
              <circle cx="8" cy="8" r="1.35" fill="currentColor" />
              <circle cx="8" cy="12.5" r="1.35" fill="currentColor" />
            </svg>
          </button>
          {menuOpen && <div className="request-menu-content" role="menu">
            <button type="button" role="menuitem" onClick={() => handleDuplicateRequest(r)}>Duplicar</button>
            <button type="button" role="menuitem" className="danger-text" onClick={() => { setOpenMenu(null); setDeleteRequestId(r.id); }}>Excluir</button>
          </div>}
        </div>
      </div>;
    })}
  </>;

  const handleSaveHoveredVariable = async ({ value, scope, secret }: { value: string; scope: VariableScope; secret: boolean }) => {
    if (!hoveredVar || !latestStateRef.current) return;
    const resolved = resolveVariableInfo(hoveredVar.key, latestStateRef.current, collection?.id);
    cancelPendingAuthAutoSave();
    await waitForInFlightAuthSave();
    const base = latestStateRef.current;
    const nextState = applyVariableEdit(base, {
      key: hoveredVar.key,
      value,
      scope,
      collectionId: collection?.id,
      variableId: resolved.found ? resolved.variableId : undefined,
      secret,
      createId: id
    });
    await api.save(nextState);
    latestStateRef.current = nextState;
    setState(nextState);
    setEditingVar(false);
  };

  return <VariableHoverContext.Provider value={variableHoverCtx}><div className={`app${busy ? " busy" : ""}${resizing === "col" ? " resizing-col" : resizing === "row" ? " resizing-row" : ""}`} style={{ "--sidebar-width": `${sidebarWidth}px` } as React.CSSProperties}>
    <header className="topbar">
      <div className="brand"><img src="/icon-192.png?v=4" alt="" /><h1>Postwoman</h1><span className="brand-divider" /><span className="workspace-label">Workspace local</span></div>
      <div className="top-actions">
        <span className="local-badge"><span /> Dados locais</span>
        {installPrompt && <button className="install-button" onClick={() => action(async () => { await installPrompt.prompt(); await installPrompt.userChoice; setInstallPrompt(null); })}>Instalar aplicativo</button>}
        <button
          type="button"
          className="theme-toggle"
          aria-pressed={theme === "dark"}
          aria-label={theme === "dark" ? "Alternar para modo claro" : "Alternar para modo escuro"}
          title={theme === "dark" ? "Modo claro" : "Modo escuro"}
          onClick={() => setTheme(current => current === "dark" ? "light" : "dark")}
        >
          {theme === "dark" ? (
            <svg aria-hidden="true" viewBox="0 0 16 16" width="14" height="14">
              <circle cx="8" cy="8" r="3.2" fill="none" stroke="currentColor" strokeWidth="1.4" />
              <path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M12.6 3.4l-1.1 1.1M4.5 11.5l-1.1 1.1" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
            </svg>
          ) : (
            <svg aria-hidden="true" viewBox="0 0 16 16" width="14" height="14">
              <path d="M13.2 9.8A5.5 5.5 0 0 1 6.2 2.8a5.5 5.5 0 1 0 7 7z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
            </svg>
          )}
          <span>{theme === "dark" ? "Claro" : "Escuro"}</span>
        </button>
        <button className="save-button" disabled={busy} onClick={save}>Salvar alterações</button>
      </div>
    </header>
    <aside className="sidebar">
      <div className="sidebar-heading"><div><span className="eyebrow">WORKSPACE LOCAL</span><h2>Collections</h2></div><button title="Nova collection" aria-label="Nova collection" className="icon-button" onClick={() => setState({ ...state, collections: [...state.collections, { id: id(), name: "Nova collection", variables: [], folders: [], auth: newAuth() }] })}>+</button></div>
      <div className="sidebar-navigation"><button className={tab === "requisição" ? "nav-active" : ""} onClick={() => setTab("requisição")}>Collections</button><button className={tab === "variáveis" ? "nav-active" : ""} onClick={() => setTab("variáveis")}>Ambientes</button><button className={tab === "histórico" ? "nav-active" : ""} onClick={() => setTab("histórico")}>Histórico</button><button className={tab === "configurações" ? "nav-active" : ""} onClick={() => setTab("configurações")}>Configurações</button></div>
      <div className="sidebar-tools"><button onClick={() => setState({ ...state, collections: [...state.collections, { id: id(), name: "Nova collection", variables: [], folders: [], auth: newAuth() }] })}>+ Nova collection</button><label className="file-button">Importar<input aria-label="Importar Postman" type="file" accept=".json,application/json" disabled={busy} onChange={e => { const file = e.target.files?.[0]; e.target.value = ""; if (file) importFile(file); }} /></label><button aria-expanded={pasteOpen} aria-controls={pasteOpen ? "paste-collection" : undefined} onClick={() => setPasteOpen(!pasteOpen)}>Colar JSON</button></div>
      {pasteOpen && <section id="paste-collection" className="paste-collection" aria-labelledby="paste-collection-title">
        <h3 id="paste-collection-title">Importar collection por texto</h3>
        <p>Cole o JSON exportado do Postman (Collection v2.1).</p>
        <textarea aria-label="JSON da collection Postman" placeholder="Cole o JSON aqui..." value={pastedJson} onChange={e => setPastedJson(e.target.value)} autoFocus />
        <div className="actions"><button className="primary" disabled={busy} onClick={importPasted}>Importar collection</button><button disabled={busy} onClick={() => { setPasteOpen(false); setPastedJson(""); }}>Cancelar</button></div>
      </section>}
      {state.collections.length === 0 && <div className="sidebar-empty"><div className="empty-icon">◇</div><strong>Nenhuma collection ainda</strong><p>Crie uma collection ou importe seus arquivos do Postman.</p></div>}
      {state.collections.map(c => <section key={c.id} className="collection">
        <div className="collection-header">
          <button type="button" className="collection-toggle" aria-expanded={!collapsedCollections.has(c.id)} aria-controls={`collection-content-${c.id}`} aria-label={`${collapsedCollections.has(c.id) ? "Expandir" : "Recolher"} collection ${c.name || "sem nome"}`} onClick={() => setCollapsedCollections(current => {
            const next = new Set(current);
            if (next.has(c.id)) next.delete(c.id); else next.add(c.id);
            return next;
          })}><svg aria-hidden="true" viewBox="0 0 16 16" width="16" height="16"><path d="m6 3.5 4.5 4.5L6 12.5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg></button>
          <button
            type="button"
            className={`collection-name-button${tab === "requisição" && activeCollectionId === c.id ? " selected" : ""}`}
            title={c.name || "Sem nome"}
            onClick={() => openCollectionTab(c.id, "overview")}
          >{c.name || "Sem nome"}</button>
          <button type="button" className="collection-action-button" title="Nova requisição" aria-label={`Nova requisição em ${c.name || "collection sem nome"}`} onClick={() => createRequestInCollection(c.id)}>+</button>
          <div className="collection-menu">
            <button
              type="button"
              className="collection-action-button"
              aria-haspopup="menu"
              aria-expanded={openMenu?.kind === "collection" && openMenu.id === c.id}
              aria-label={`Mais opções da collection ${c.name || "sem nome"}`}
              title="Mais opções"
              onClick={() => setOpenMenu(current => current?.kind === "collection" && current.id === c.id ? null : { kind: "collection", id: c.id })}
            >
              <svg aria-hidden="true" viewBox="0 0 16 16" width="15" height="15">
                <circle cx="8" cy="3.5" r="1.35" fill="currentColor" />
                <circle cx="8" cy="8" r="1.35" fill="currentColor" />
                <circle cx="8" cy="12.5" r="1.35" fill="currentColor" />
              </svg>
            </button>
            {openMenu?.kind === "collection" && openMenu.id === c.id && <div className="collection-menu-content" role="menu">
              <button type="button" role="menuitem" onClick={() => createRequestInCollection(c.id)}>+ Nova requisição</button>
              <button type="button" role="menuitem" onClick={() => { openCollectionTab(c.id, "overview"); setOpenMenu(null); }}>Overview</button>
              <button type="button" role="menuitem" onClick={() => { openCollectionTab(c.id, "auth"); setOpenMenu(null); }}>Autorização</button>
              <label>Nova pasta (subpastas: /)
                <div className="folder">
                  <input
                    placeholder="Ex: Pasta / Subpasta"
                    value={folderDrafts[c.id] ?? ""}
                    onChange={e => setFolderDrafts({ ...folderDrafts, [c.id]: e.target.value })}
                    onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); addFolderToCollection(c); } }}
                  />
                  <button type="button" onClick={() => addFolderToCollection(c)}>+ Pasta</button>
                </div>
              </label>
              <hr className="menu-divider" />
              <button type="button" role="menuitem" className="danger-text" onClick={() => { setOpenMenu(null); setDeleteCollectionId(c.id); }}>Excluir collection</button>
            </div>}
          </div>
        </div>
        <div id={`collection-content-${c.id}`} className="collection-content" hidden={collapsedCollections.has(c.id)}>
          {renderTree(c, buildFolderTree(c.folders, state.requests.filter(r => r.collectionId === c.id)))}
        </div>
      </section>)}
    </aside>
    <div
      className={`sidebar-resizer${resizing === "col" ? " dragging" : ""}`}
      role="separator"
      aria-orientation="vertical"
      aria-label="Redimensionar painel de collections"
      aria-valuemin={MIN_SIDEBAR_WIDTH}
      aria-valuemax={MAX_SIDEBAR_WIDTH}
      aria-valuenow={sidebarWidth}
      tabIndex={0}
      title="Arraste para redimensionar (duplo clique para restaurar)"
      onPointerDown={startSidebarResize}
      onDoubleClick={() => setSidebarWidth(DEFAULT_SIDEBAR_WIDTH)}
      onKeyDown={event => {
        if (event.key === "ArrowLeft") {
          event.preventDefault();
          setSidebarWidth(w => clampSidebarWidth(w + 20, window.innerWidth));
        } else if (event.key === "ArrowRight") {
          event.preventDefault();
          setSidebarWidth(w => clampSidebarWidth(w - 20, window.innerWidth));
        } else if (event.key === "Home") {
          event.preventDefault();
          setSidebarWidth(DEFAULT_SIDEBAR_WIDTH);
        }
      }}
    />
    <main className="workspace">
      <div className="workspace-bar"><nav className="request-tabs" aria-label="Abas de requisições">
        {openTabs.map(entry => {
          const key = tabKey(entry);
          const active = tab === "requisição" && activeTabKey === key;
          if (entry.kind === "collection") {
            const targetCollection = state.collections.find(c => c.id === entry.collectionId);
            if (!targetCollection) return null;
            return <div className={`request-tab${active ? " active" : ""}`} key={key}><button className="request-tab-select" aria-current={active ? "page" : undefined} onClick={() => openTab({ kind: "collection", collectionId: entry.collectionId })}><svg className="tab-collection-icon" aria-hidden="true" viewBox="0 0 16 16"><path d="M2 3.5h4.5l1.3 1.5H14v7.5H2z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" /></svg><span>{targetCollection.name || "Sem nome"}</span></button><button className="request-tab-close" aria-label={`Fechar aba ${targetCollection.name || "sem nome"}`} onClick={() => closeTabs([key])}>×</button></div>;
          }
          const request = state.requests.find(r => r.id === entry.id);
          if (!request) return null;
          return <div className={`request-tab${active ? " active" : ""}`} key={key}><button className="request-tab-select" aria-current={active ? "page" : undefined} onClick={() => openRequest(entry.id)}><strong className={methodClass(request.method)}>{request.method}</strong><span>{request.name || "Sem nome"}</span></button><button className="request-tab-close" aria-label={`Fechar aba ${request.name || "sem nome"}`} onClick={() => closeTabs([key])}>×</button></div>;
        })}
        {tab !== "requisição" && <span className="workspace-view-label">{tab === "variáveis" ? "Variáveis e ambientes" : tab === "configurações" ? "Configurações gerais" : "Histórico"}</span>}
        {tab === "requisição" && openTabs.length === 0 && <span className="workspace-view-label">Nova requisição</span>}
      </nav><div className="environment-picker"><span>Ambiente</span><select aria-label="Ambiente ativo" value={state.activeEnvironmentId} onChange={e => setState({ ...state, activeEnvironmentId: e.target.value })}><option value="">Nenhum ambiente</option>{state.environments.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}</select></div></div>
      <div className="workspace-content">
      {message && <div role="status" className="message">{message}</div>}
      {tab === "configurações" ? <section className="editor-panel"><h2>Configurações gerais</h2>
        <h3>Aparência</h3>
        <label><input type="checkbox" checked={theme === "dark"} onChange={e => setTheme(e.target.checked ? "dark" : "light")} /> Usar modo escuro</label>
        <p className="setting-note">A preferência de tema é salva automaticamente neste navegador.</p>
        <h3>Segurança da conexão</h3>
        <label><input type="checkbox" checked={state.settings?.skipTlsVerification === true} onChange={e => setState({ ...state, settings: { ...state.settings, skipTlsVerification: e.target.checked }, requests: state.requests.map(({ skipTlsVerification, ...request }) => request) })} /> Desativar verificação do certificado TLS para todas as chamadas</label>
        <p className="tls-warning">Inseguro: senhas e outros dados podem ser interceptados. A opção afeta todas as requisições, redirecionamentos e chamadas de token OAuth. Prefira corrigir o endereço e o certificado do servidor.</p>
        {state.requests.some(request => request.skipTlsVerification === true) && <p>A antiga configuração por requisição não é mais aplicada. Ative esta opção global se desejar mantê-la para todas as chamadas.</p>}
        <p>Clique em Salvar alterações para manter esta configuração.</p>
      </section> : tab === "histórico" ? <><h2>Histórico</h2><p>Somente metadados, sem URLs, headers ou corpos.</p>{state.history.map(h => <div className="history" key={h.id}>{new Date(h.at).toLocaleString("pt-BR")} — <strong className={methodClass(h.method)}>{h.method}</strong> {h.requestName} — {h.status} — {h.duration} ms</div>)}</>
      : tab === "variáveis" ? <><h2>Variáveis globais</h2><Rows rows={state.globals} secrets onChange={globals => setState({ ...state, globals })} />
        <h2>Ambientes</h2><div className="row"><select value={state.activeEnvironmentId} onChange={e => setState({ ...state, activeEnvironmentId: e.target.value })}><option value="">Nenhum ambiente ativo</option>{state.environments.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}</select><button onClick={() => { const env = { id: id(), name: "Novo ambiente", variables: [] }; setState({ ...state, environments: [...state.environments, env], activeEnvironmentId: env.id }); }}>+ Ambiente</button></div>
        {activeEnvironment && <><input aria-label="Nome do ambiente" value={activeEnvironment.name} onChange={e => setState({ ...state, environments: state.environments.map(x => x.id === activeEnvironment.id ? { ...x, name: e.target.value } : x) })} /><Rows rows={activeEnvironment.variables} secrets onChange={variables => setState({ ...state, environments: state.environments.map(x => x.id === activeEnvironment.id ? { ...x, variables } : x) })} /><button onClick={() => { if (confirm("Excluir ambiente?")) setState({ ...state, environments: state.environments.filter(e => e.id !== activeEnvironment.id), activeEnvironmentId: "" }); }}>Excluir ambiente</button></>}
        {collection && <><h2>Variáveis da collection: {collection.name}</h2><Rows rows={collection.variables} secrets onChange={variables => setState({ ...state, collections: state.collections.map(x => x.id === collection.id ? { ...x, variables } : x) })} /></>}
      </> : activeWorkspaceTab?.kind === "collection" && activeCollection ? (() => {
        const collectionRequests = state.requests.filter(r => r.collectionId === activeCollection.id);
        const summary = summarizeCollection(activeCollection, collectionRequests);
        const updateActiveCollection = (patch: Partial<Collection>) =>
          setState({ ...state, collections: state.collections.map(c => c.id === activeCollection.id ? { ...c, ...patch } : c) });
        const setActiveCollectionSubTab = (subTab: CollectionSubTab) =>
          setCollectionTabs(current => ({ ...current, [activeCollection.id]: subTab }));
        return <>
          <div className="editor-heading">
            <div>
              <span className="eyebrow">COLLECTION</span>
              <div className="row request-meta">
                <input aria-label="Nome da collection" value={activeCollection.name} onChange={e => updateActiveCollection({ name: e.target.value })} />
              </div>
            </div>
            <div className="editor-heading-actions">
              <button type="button" className="subtle-button" onClick={() => createRequestInCollection(activeCollection.id)}>+ Nova requisição</button>
              <button type="button" className="subtle-button danger-text" onClick={() => setDeleteCollectionId(activeCollection.id)}>Excluir</button>
            </div>
          </div>
          <nav className="editor-tabs" aria-label="Configuração da collection">
            <button className={collectionSubTab === "overview" ? "active" : ""} aria-pressed={collectionSubTab === "overview"} onClick={() => setActiveCollectionSubTab("overview")}>Overview</button>
            <button className={collectionSubTab === "auth" ? "active" : ""} aria-pressed={collectionSubTab === "auth"} onClick={() => setActiveCollectionSubTab("auth")}>Autorização</button>
            <button className={collectionSubTab === "variables" ? "active" : ""} aria-pressed={collectionSubTab === "variables"} onClick={() => setActiveCollectionSubTab("variables")}>{`Variáveis${summary.variableCount > 0 ? ` (${summary.variableCount})` : ""}`}</button>
          </nav>
          {collectionSubTab === "overview" && <section className="editor-panel">
            <div className="overview-stats">
              <div className="overview-card">
                <span className="overview-card-label">Requisições</span>
                <strong className="overview-card-value">{summary.requestCount}</strong>
                {summary.methodCounts.length > 0 ? <div className="overview-method-pills">{summary.methodCounts.map(m => <span className="overview-method-pill" key={m.method}><strong className={methodClass(m.method)}>{m.method}</strong> {m.count}</span>)}</div> : <span className="overview-card-sub">Nenhuma requisição</span>}
              </div>
              <div className="overview-card">
                <span className="overview-card-label">Pastas</span>
                <strong className="overview-card-value">{summary.folderCount}</strong>
                <span className="overview-card-sub">{summary.folderCount === 1 ? "pasta organizada" : "pastas organizadas"}</span>
              </div>
              <button type="button" className="overview-card overview-card-button" onClick={() => setActiveCollectionSubTab("variables")}>
                <span className="overview-card-label">Variáveis</span>
                <strong className="overview-card-value">{summary.variableCount}</strong>
                <span className="overview-card-sub">{summary.activeVariableCount} {summary.activeVariableCount === 1 ? "ativa" : "ativas"}</span>
              </button>
              <button type="button" className="overview-card overview-card-button" onClick={() => setActiveCollectionSubTab("auth")}>
                <span className="overview-card-label">Autorização</span>
                <strong className="overview-card-value overview-card-value-sm">{summary.authLabel}</strong>
                <span className="overview-card-sub">Configurar autorização</span>
              </button>
            </div>
            <div className="overview-section">
              <h3>Descrição</h3>
              <textarea
                className="overview-description"
                aria-label="Descrição da collection"
                placeholder="Adicione uma descrição para documentar esta collection..."
                value={activeCollection.description ?? ""}
                onChange={e => updateActiveCollection({ description: e.target.value })}
              />
            </div>
            <div className="overview-section">
              <h3>Requisições ({summary.requestCount})</h3>
              {collectionRequests.length > 0 ? <div className="overview-requests">
                {collectionRequests.map(r => <button type="button" className="overview-request-row" key={r.id} onClick={() => openRequest(r.id)}>
                  <strong className={methodClass(r.method)}>{r.method}</strong>
                  <span className="overview-request-name">{r.name || "Sem nome"}</span>
                  {r.folder && <span className="overview-request-folder">{r.folder}</span>}
                  {r.url ? <VariableText className="overview-request-url" text={r.url} /> : <span className="overview-request-url">Sem URL</span>}
                </button>)}
              </div> : <div className="overview-empty">
                <p className="setting-note">Nenhuma requisição nesta collection ainda.</p>
                <button type="button" onClick={() => createRequestInCollection(activeCollection.id)}>+ Nova requisição</button>
              </div>}
            </div>
          </section>}
          {collectionSubTab === "auth" && <section className="editor-panel">
            <div className="auth-panel-header"><h3>Autorização compartilhada</h3>{renderAuthSaveStatus()}</div>
            <p className="setting-note">As requisições configuradas para herdar usam esta autorização. As edições são salvas automaticamente.</p>
            <AuthFields
              auth={activeCollection.auth ?? newAuth()}
              busy={busy}
              onChange={auth => {
                if (auth.type !== "inherit") {
                  const value: Auth = { ...auth, type: auth.type };
                  scheduleAuthAutoSave({ ...state, collections: state.collections.map(c => c.id === activeCollection.id ? { ...c, auth: value } : c) });
                }
              }}
              onToken={() => action(async () => {
                cancelPendingAuthAutoSave();
                await waitForInFlightAuthSave();
                await api.save(latestStateRef.current ?? state);
                setState(await api.oauthToken(activeCollection.id, "collection"));
                setAuthSaveStatus("saved");
                setMessage("Token da collection obtido e salvo.");
              })}
            />
          </section>}
          {collectionSubTab === "variables" && <section className="editor-panel">
            <h3>Variáveis da collection</h3>
            <p className="setting-note">Use {"{{chave}}"} nas URLs, headers, parâmetros, body e autenticação das requisições desta collection.</p>
            <Rows rows={activeCollection.variables} secrets onChange={variables => updateActiveCollection({ variables })} />
          </section>}
        </>;
      })() : item ? <>
        <div className="editor-heading"><div><span className="eyebrow">REQUISIÇÃO REST</span><div className="row request-meta"><input aria-label="Nome da requisição" value={item.name} onChange={e => updateRequest({ name: e.target.value })} /><select aria-label="Pasta" value={item.folder} onChange={e => updateRequest({ folder: e.target.value })}><option value="">Raiz da collection</option>{collection && folderPaths(buildFolderTree(collection.folders, state.requests.filter(r => r.collectionId === collection.id))).map(folder => <option key={folder} value={folder}>{folder}</option>)}</select></div></div><div className="editor-heading-actions"><button type="button" className="subtle-button" onClick={() => handleDuplicateRequest(item)}>Duplicar</button><button type="button" className="subtle-button danger-text" onClick={() => setDeleteRequestId(item.id)}>Excluir</button></div></div>
        <div className="row request-url"><select aria-label="Método" className={methodClass(item.method)} value={item.method} onChange={e => updateRequest({ method: e.target.value })}>{HTTP_METHODS.map(m => <option key={m} value={m} className={methodClass(m)}>{m}</option>)}{!HTTP_METHODS.includes(item.method as (typeof HTTP_METHODS)[number]) && <option value={item.method} className={methodClass(item.method)}>{item.method}</option>}</select><VariableInput placeholder="https://exemplo.com/api" value={item.url} onChange={e => updateRequest({ url: e.target.value })} /><button className="primary" disabled={busy} onClick={send}>{sending ? "Enviando..." : "Enviar"}</button></div>
        {state.settings?.skipTlsVerification && <p className="tls-warning">Verificação do certificado TLS desativada globalmente.</p>}
        <nav className="editor-tabs" aria-label="Configuração da requisição">{([["params", "Parâmetros"], ["body", "Body"], ["headers", "Headers"], ["auth", "Autenticação"]] as const).map(([key, label]) => <button key={key} className={editorTab === key ? "active" : ""} aria-pressed={editorTab === key} onClick={() => setEditorTabs(current => ({ ...current, [selected]: key }))}>{label}</button>)}</nav>
        <div className="editor-panel" style={{ minHeight: editorHeight }} hidden={editorTab !== "params"}><h3>Parâmetros de consulta</h3><Rows rows={item.params} enableVariableHover onChange={params => updateRequest({ params })} /></div>
        <div className="editor-panel" style={{ minHeight: editorHeight }} hidden={editorTab !== "headers"}><h3>Headers</h3><Rows rows={item.headers} enableVariableHover onChange={headers => updateRequest({ headers })} /></div>
        <div className="editor-panel" style={{ minHeight: editorHeight }} hidden={editorTab !== "auth"}>
          <div className="auth-panel-header"><h3>Autenticação</h3>{renderAuthSaveStatus()}</div>
          <AuthFields
            auth={item.auth}
            allowInherit
            busy={busy}
            onChange={auth => scheduleAuthAutoSave({ ...state, requests: state.requests.map(r => r.id === selected ? { ...r, auth } : r) })}
            onToken={() => action(async () => {
              cancelPendingAuthAutoSave();
              await waitForInFlightAuthSave();
              await api.save(latestStateRef.current ?? state);
              setState(await api.oauthToken(item.id));
              setAuthSaveStatus("saved");
              setMessage("Token obtido e salvo.");
            })}
          />
          {item.auth.type === "inherit" && (collection ? <div className="inherited-auth"><p>Autenticação herdada de {collection.name}.</p><AuthFields auth={collection.auth ?? newAuth()} busy={busy} readOnly onChange={() => {}} /><button onClick={() => openCollectionTab(collection.id, "auth")}>Editar autorização da collection</button></div> : <p>Collection não encontrada.</p>)}
        </div>
        <div className="editor-panel" style={{ minHeight: editorHeight }} hidden={editorTab !== "body"}><h3>Corpo da requisição</h3><select value={item.bodyType} onChange={e => updateRequest({ bodyType: e.target.value as RequestItem["bodyType"] })}><option value="none">Nenhum</option><option value="json">JSON</option><option value="text">Texto</option><option value="urlencoded">URL encoded</option><option value="formdata">Form-data</option></select>
        {(item.bodyType === "json" || item.bodyType === "text") && <VariableTextarea aria-label="Body" value={item.body} onChange={e => updateRequest({ body: e.target.value })} />}
        {(item.bodyType === "formdata" || item.bodyType === "urlencoded") && <div>{item.form.map((field, i) => <div className="row" key={field.id}>
          <input type="checkbox" aria-label="Ativo" checked={field.enabled} onChange={e => updateRequest({ form: item.form.map((f, n) => n === i ? { ...f, enabled: e.target.checked } : f) })} />
          <VariableInput placeholder="Chave" value={field.key} onChange={e => updateRequest({ form: item.form.map((f, n) => n === i ? { ...f, key: e.target.value } : f) })} />
          {field.file ? (
            <input placeholder="Selecione um arquivo" readOnly value={field.value} onChange={e => updateRequest({ form: item.form.map((f, n) => n === i ? { ...f, value: e.target.value } : f) })} />
          ) : (
            <VariableInput placeholder="Valor" value={field.value} onChange={e => updateRequest({ form: item.form.map((f, n) => n === i ? { ...f, value: e.target.value } : f) })} />
          )}
          {item.bodyType === "formdata" && <label><input type="checkbox" checked={!!field.file} onChange={e => updateRequest({ form: item.form.map((f, n) => n === i ? { ...f, file: e.target.checked } : f) })} /> Arquivo</label>}
          {item.bodyType === "formdata" && field.file && <label className="file-button">Selecionar<input type="file" aria-label={`Selecionar arquivo ${field.key}`} onChange={e => { const file = e.target.files?.[0]; if (file) { setFiles({ ...files, [field.id]: file }); updateRequest({ form: item.form.map((f, n) => n === i ? { ...f, value: file.name } : f) }); } }} /></label>}
          <button onClick={() => updateRequest({ form: item.form.filter((_, n) => n !== i) })}>Remover</button>
        </div>)}<button onClick={() => updateRequest({ form: [...item.form, { id: id(), key: "", value: "", enabled: true }] })}>+ Adicionar</button></div>}
        </div>
        <div
          className={`panel-resizer${resizing === "row" ? " dragging" : ""}`}
          role="separator"
          aria-orientation="horizontal"
          aria-label="Redimensionar área da requisição e resposta"
          aria-valuemin={MIN_EDITOR_HEIGHT}
          aria-valuemax={MAX_EDITOR_HEIGHT}
          aria-valuenow={editorHeight}
          tabIndex={0}
          title="Arraste para redimensionar (duplo clique para restaurar)"
          onPointerDown={startPanelResize}
          onDoubleClick={() => setEditorHeight(DEFAULT_EDITOR_HEIGHT)}
          onKeyDown={event => {
            if (event.key === "ArrowDown") {
              event.preventDefault();
              setEditorHeight(h => clampEditorHeight(h + 20));
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              setEditorHeight(h => clampEditorHeight(h - 20));
            } else if (event.key === "Home") {
              event.preventDefault();
              setEditorHeight(DEFAULT_EDITOR_HEIGHT);
            }
          }}
        />
        <section className="response-panel"><div className="response-heading"><h2>Resposta</h2>{response && <div className="response-actions"><span className="response-status">{response.status} {response.statusText} <span>·</span> {response.duration} ms</span><button onClick={() => action(async () => { if (!navigator.clipboard) throw new Error("Área de transferência indisponível neste navegador."); await navigator.clipboard.writeText(formattedResponse); setMessage("Conteúdo da resposta copiado."); })}>Copiar conteúdo</button></div>}</div>
          {sending ? <div className="response-empty" role="status"><span className="loading-spinner" aria-hidden="true" /><strong>Enviando requisição...</strong><p>Aguardando resposta do servidor.</p></div> : response ? <><details><summary>Headers da resposta</summary><pre>{response.headers.map(([k, v]) => `${k}: ${v}`).join("\n")}</pre></details><pre className="response-body" aria-label="Corpo da resposta">{formattedResponse}</pre></> : <div className="response-empty"><span className="response-symbol">↗</span><strong>Pronto para enviar</strong><p>Envie uma requisição para visualizar a resposta aqui.</p></div>}
        </section>
      </> : <div className="empty"><img className="welcome-icon" src="/icon-512.png?v=4" alt="" /><span className="eyebrow">SEU WORKSPACE DE API</span><h2>Suas APIs, no seu computador.</h2><p>Organize, envie e explore suas requisições em um só lugar.</p></div>}
      </div>
    </main>
    <footer className="statusbar"><span><span className="status-dot" /> Servidor local</span><span>Postwoman · workspace privado · Desenvolvido por Rodrigo Barreto</span></footer>
    {collectionToDelete && <div className="modal-backdrop" onClick={() => setDeleteCollectionId(null)}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="delete-collection-title" onClick={e => e.stopPropagation()}>
        <h2 id="delete-collection-title">Excluir collection</h2>
        <p>Tem certeza que deseja excluir a collection <strong>{collectionToDelete.name || "Sem nome"}</strong>{deleteCollectionRequestCount > 0 ? ` e suas ${deleteCollectionRequestCount} ${deleteCollectionRequestCount === 1 ? "requisição" : "requisições"}` : ""}? Esta ação não poderá ser desfeita depois de salvar.</p>
        <div className="modal-actions">
          <button type="button" autoFocus onClick={() => setDeleteCollectionId(null)}>Cancelar</button>
          <button type="button" className="danger-button" onClick={confirmDeleteCollection}>Excluir collection</button>
        </div>
      </div>
    </div>}
    {requestToDelete && <div className="modal-backdrop" onClick={() => setDeleteRequestId(null)}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="delete-request-title" onClick={e => e.stopPropagation()}>
        <h2 id="delete-request-title">Excluir requisição</h2>
        <p>Tem certeza que deseja excluir a requisição <strong>{requestToDelete.name || "Sem nome"}</strong>? Esta ação não poderá ser desfeita depois de salvar.</p>
        <div className="modal-actions">
          <button type="button" autoFocus onClick={() => setDeleteRequestId(null)}>Cancelar</button>
          <button type="button" className="danger-button" onClick={confirmDeleteRequest}>Excluir requisição</button>
        </div>
      </div>
    </div>}
    {hoveredVar && <VariablePopover
      variable={resolveVariableInfo(hoveredVar.key, state, collection?.id)}
      anchorRect={hoveredVar.rect}
      editing={editingVar}
      hasActiveEnvironment={!!activeEnvironment}
      activeEnvironmentName={activeEnvironment?.name}
      hasCollection={!!collection}
      collectionName={collection?.name}
      defaultCreateScope={activeEnvironment ? "environment" : collection ? "collection" : "global"}
      onStartEdit={() => {
        clearHoverCloseTimer();
        setEditingVar(true);
      }}
      onCancelEdit={() => setEditingVar(false)}
      onSave={handleSaveHoveredVariable}
      onMouseEnter={() => {
        hoverActiveRef.current = true;
        clearHoverCloseTimer();
      }}
      onMouseLeave={() => {
        hoverActiveRef.current = false;
        scheduleHoverClose();
      }}
      onClose={() => {
        setEditingVar(false);
        setHoveredVar(null);
      }}
    />}
  </div></VariableHoverContext.Provider>;
}

applyTheme(readInitialTheme());
createRoot(document.getElementById("root")!).render(<App />);
