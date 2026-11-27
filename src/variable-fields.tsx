import React, { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { parseVariableSegments, scopeLabel, type ResolvedVariable, type VariableScope } from "./variables";

export type VariableHoverContextValue = {
  resolve: (key: string) => ResolvedVariable;
  onTokenHover: (key: string, rect: DOMRect) => void;
  onTokenLeave: () => void;
};

export const VariableHoverContext = createContext<VariableHoverContextValue | null>(null);

function tokenStatusClass(resolved?: ResolvedVariable): string {
  if (!resolved || !resolved.found) return "unresolved";
  return resolved.enabled ? "resolved" : "disabled";
}

function renderBackdropSegments(text: string, ctx: VariableHoverContextValue | null, trailingNewline = false) {
  const segments = parseVariableSegments(text);
  return (
    <>
      {segments.map((seg, index) =>
        seg.type === "variable" ? (
          <span
            key={index}
            className={`var-token ${tokenStatusClass(ctx?.resolve(seg.name))}`}
            data-var-name={seg.name}
          >
            {seg.raw}
          </span>
        ) : (
          <React.Fragment key={index}>{seg.text}</React.Fragment>
        )
      )}
      {trailingNewline ? "\n" : null}
    </>
  );
}

/** Single-line text input that highlights `{{variable}}` tokens and reports hover coordinates. */
export function VariableInput({
  className,
  value,
  type = "text",
  onChange,
  onScroll,
  onKeyUp,
  onSelect,
  onMouseMove,
  onMouseLeave,
  ...rest
}: React.InputHTMLAttributes<HTMLInputElement>) {
  const ctx = useContext(VariableHoverContext);
  const inputRef = useRef<HTMLInputElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const valueStr = typeof value === "string" ? value : String(value ?? "");

  const syncScroll = () => {
    if (inputRef.current && backdropRef.current) {
      backdropRef.current.scrollLeft = inputRef.current.scrollLeft;
    }
  };

  useEffect(() => {
    syncScroll();
  }, [valueStr]);

  if (type === "password") {
    return (
      <input
        {...rest}
        type={type}
        value={value}
        className={className}
        onChange={onChange}
        onScroll={onScroll}
        onKeyUp={onKeyUp}
        onSelect={onSelect}
        onMouseMove={onMouseMove}
        onMouseLeave={onMouseLeave}
      />
    );
  }

  const handleMouseMove = (event: React.MouseEvent<HTMLInputElement>) => {
    onMouseMove?.(event);
    if (!ctx || !valueStr.includes("{{") || !inputRef.current || !backdropRef.current) return;
    syncScroll();
    const inputRect = inputRef.current.getBoundingClientRect();
    const tokens = Array.from(backdropRef.current.querySelectorAll<HTMLElement>("[data-var-name]"));
    for (const token of tokens) {
      const rect = token.getBoundingClientRect();
      const left = Math.max(rect.left, inputRect.left);
      const right = Math.min(rect.right, inputRect.right);
      const top = Math.max(rect.top, inputRect.top);
      const bottom = Math.min(rect.bottom, inputRect.bottom);
      if (right > left && bottom > top && event.clientX >= left && event.clientX <= right && event.clientY >= top && event.clientY <= bottom) {
        const varName = token.dataset.varName;
        if (varName) {
          ctx.onTokenHover(varName, new DOMRect(left, top, right - left, bottom - top));
          return;
        }
      }
    }
    ctx.onTokenLeave();
  };

  return (
    <div className={`var-field var-field-input${className ? ` ${className}` : ""}`}>
      <div className="var-backdrop" ref={backdropRef} aria-hidden="true">
        {renderBackdropSegments(valueStr, ctx)}
      </div>
      <input
        {...rest}
        ref={inputRef}
        type={type}
        value={value}
        className="var-control"
        onChange={event => {
          onChange?.(event);
          requestAnimationFrame(syncScroll);
        }}
        onScroll={event => {
          syncScroll();
          onScroll?.(event);
        }}
        onKeyUp={event => {
          syncScroll();
          onKeyUp?.(event);
        }}
        onSelect={event => {
          syncScroll();
          onSelect?.(event);
        }}
        onMouseMove={handleMouseMove}
        onMouseLeave={event => {
          onMouseLeave?.(event);
          ctx?.onTokenLeave();
        }}
      />
    </div>
  );
}

/** Multi-line textarea that highlights `{{variable}}` tokens and reports hover coordinates. */
export function VariableTextarea({
  className,
  value,
  onChange,
  onScroll,
  onKeyUp,
  onSelect,
  onMouseMove,
  onMouseLeave,
  ...rest
}: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const ctx = useContext(VariableHoverContext);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const valueStr = typeof value === "string" ? value : String(value ?? "");

  const syncLayout = () => {
    const textarea = textareaRef.current;
    const backdrop = backdropRef.current;
    if (!textarea || !backdrop) return;
    backdrop.style.width = `${textarea.clientWidth}px`;
    backdrop.style.height = `${textarea.clientHeight}px`;
    backdrop.scrollTop = textarea.scrollTop;
    backdrop.scrollLeft = textarea.scrollLeft;
  };

  useEffect(() => {
    syncLayout();
  }, [valueStr]);

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => syncLayout());
    observer.observe(textarea);
    return () => observer.disconnect();
  }, []);

  const handleMouseMove = (event: React.MouseEvent<HTMLTextAreaElement>) => {
    onMouseMove?.(event);
    if (!ctx || !valueStr.includes("{{") || !textareaRef.current || !backdropRef.current) return;
    syncLayout();
    const boxRect = textareaRef.current.getBoundingClientRect();
    const tokens = Array.from(backdropRef.current.querySelectorAll<HTMLElement>("[data-var-name]"));
    for (const token of tokens) {
      const clientRects = token.getClientRects();
      for (let i = 0; i < clientRects.length; i++) {
        const rect = clientRects.item(i);
        if (!rect) continue;
        const left = Math.max(rect.left, boxRect.left);
        const right = Math.min(rect.right, boxRect.right);
        const top = Math.max(rect.top, boxRect.top);
        const bottom = Math.min(rect.bottom, boxRect.bottom);
        if (right > left && bottom > top && event.clientX >= left && event.clientX <= right && event.clientY >= top && event.clientY <= bottom) {
          const varName = token.dataset.varName;
          if (varName) {
            ctx.onTokenHover(varName, new DOMRect(left, top, right - left, bottom - top));
            return;
          }
        }
      }
    }
    ctx.onTokenLeave();
  };

  return (
    <div className={`var-field var-field-textarea${className ? ` ${className}` : ""}`}>
      <div className="var-backdrop" ref={backdropRef} aria-hidden="true">
        {renderBackdropSegments(valueStr, ctx, valueStr.endsWith("\n"))}
      </div>
      <textarea
        {...rest}
        ref={textareaRef}
        value={value}
        className="var-control"
        onChange={event => {
          onChange?.(event);
          requestAnimationFrame(syncLayout);
        }}
        onScroll={event => {
          syncLayout();
          onScroll?.(event);
        }}
        onKeyUp={event => {
          syncLayout();
          onKeyUp?.(event);
        }}
        onSelect={event => {
          syncLayout();
          onSelect?.(event);
        }}
        onMouseMove={handleMouseMove}
        onMouseLeave={event => {
          onMouseLeave?.(event);
          ctx?.onTokenLeave();
        }}
      />
    </div>
  );
}

/** Read-only text span that highlights `{{variable}}` tokens and exposes hover inspection. */
export function VariableText({ text, className }: { text: string; className?: string }) {
  const ctx = useContext(VariableHoverContext);
  const segments = useMemo(() => parseVariableSegments(text), [text]);
  return (
    <span className={className}>
      {segments.map((seg, index) =>
        seg.type === "variable" ? (
          <span
            key={index}
            className={`var-token-inline ${tokenStatusClass(ctx?.resolve(seg.name))}`}
            onMouseEnter={event => ctx?.onTokenHover(seg.name, event.currentTarget.getBoundingClientRect())}
            onMouseLeave={() => ctx?.onTokenLeave()}
          >
            {seg.raw}
          </span>
        ) : (
          <React.Fragment key={index}>{seg.text}</React.Fragment>
        )
      )}
    </span>
  );
}

type VariablePopoverProps = {
  variable: ResolvedVariable;
  anchorRect: DOMRect;
  editing: boolean;
  hasActiveEnvironment: boolean;
  activeEnvironmentName?: string;
  hasCollection: boolean;
  collectionName?: string;
  defaultCreateScope: VariableScope;
  onStartEdit: () => void;
  onCancelEdit: () => void;
  onSave: (params: { value: string; scope: VariableScope; secret: boolean }) => Promise<void>;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onClose: () => void;
};

/** Floating popover showing resolved variable details and inline editing controls. */
export function VariablePopover({
  variable,
  anchorRect,
  editing,
  hasActiveEnvironment,
  activeEnvironmentName,
  hasCollection,
  collectionName,
  defaultCreateScope,
  onStartEdit,
  onCancelEdit,
  onSave,
  onMouseEnter,
  onMouseLeave,
  onClose
}: VariablePopoverProps) {
  const popoverRef = useRef<HTMLDivElement>(null);
  const editInputRef = useRef<HTMLInputElement>(null);
  const [revealSecret, setRevealSecret] = useState(false);
  const [draftValue, setDraftValue] = useState(variable.value);
  const [draftScope, setDraftScope] = useState<VariableScope>(variable.scope ?? defaultCreateScope);
  const [draftSecret, setDraftSecret] = useState(variable.secret);
  const [revealEdit, setRevealEdit] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [copied, setCopied] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [position, setPosition] = useState<{ top: number; left: number; above: boolean }>({
    top: anchorRect.bottom + 8,
    left: Math.max(12, anchorRect.left),
    above: false
  });

  useEffect(() => {
    setRevealSecret(false);
    setDraftValue(variable.value);
    setDraftScope(variable.scope ?? defaultCreateScope);
    setDraftSecret(variable.secret);
    setRevealEdit(false);
    setSaveError("");
    setCopied(false);
  }, [variable.key, variable.value, variable.scope, variable.secret, defaultCreateScope]);

  useEffect(() => {
    if (editing) {
      requestAnimationFrame(() => editInputRef.current?.focus());
    }
  }, [editing]);

  useLayoutEffect(() => {
    const el = popoverRef.current;
    if (!el) return;
    const width = el.offsetWidth || 320;
    const height = el.offsetHeight || 160;
    const margin = 12;
    const gap = 8;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let top = anchorRect.bottom + gap;
    let above = false;
    if (top + height > vh - margin && anchorRect.top - gap - height >= margin) {
      top = anchorRect.top - gap - height;
      above = true;
    } else if (top + height > vh - margin) {
      top = Math.max(margin, vh - height - margin);
    }
    const left = Math.min(Math.max(margin, anchorRect.left), Math.max(margin, vw - width - margin));
    setPosition({ top, left, above });
  }, [anchorRect, editing, variable.key, variable.value, variable.found, revealSecret, saveError]);

  const handleCopy = async () => {
    if (!navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(variable.value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      /* ignore */
    }
  };

  const handleSave = async () => {
    setSaving(true);
    setSaveError("");
    try {
      await onSave({
        value: draftValue,
        scope: variable.found && variable.scope ? variable.scope : draftScope,
        secret: draftSecret
      });
      setSavedNotice(true);
      window.setTimeout(() => setSavedNotice(false), 1800);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  };

  const badgeText = variable.found && variable.scope
    ? variable.scope === "environment"
      ? "Ambiente"
      : variable.scope === "collection"
        ? "Collection"
        : "Global"
    : "Não definida";

  return (
    <div
      ref={popoverRef}
      className={`var-popover${position.above ? " above" : ""}${editing ? " editing" : ""}`}
      style={{ top: position.top, left: position.left }}
      role="dialog"
      aria-label={`Variável ${variable.key}`}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onMouseDown={event => event.stopPropagation()}
    >
      <div className="var-popover-header">
        <code className="var-popover-key">{`{{${variable.key}}}`}</code>
        <div className="var-popover-badges">
          <span className={`var-scope-badge ${variable.found && variable.scope ? variable.scope : "missing"}`}>
            {badgeText}
          </span>
          {variable.found && !variable.enabled && <span className="var-disabled-badge">desativada</span>}
          {editing && (
            <button type="button" className="var-popover-close" aria-label="Fechar" onClick={onClose}>
              ×
            </button>
          )}
        </div>
      </div>

      {variable.found && variable.scope && !editing && (
        <div className="var-popover-scope-detail">{scopeLabel(variable.scope, variable.scopeName)}</div>
      )}

      {!editing ? (
        <>
          <div className="var-popover-body">
            {!variable.found ? (
              <p className="var-popover-empty">Variável ainda não definida no ambiente ativo, collection ou global.</p>
            ) : variable.secret && !revealSecret ? (
              <div className="var-popover-value-row">
                <span className="var-popover-secret">••••••••••••</span>
                <button type="button" className="var-popover-link" onClick={() => setRevealSecret(true)}>
                  Mostrar
                </button>
              </div>
            ) : variable.value === "" ? (
              <div className="var-popover-value-row">
                <span className="var-popover-muted">(vazio)</span>
                {variable.secret && (
                  <button type="button" className="var-popover-link" onClick={() => setRevealSecret(false)}>
                    Ocultar
                  </button>
                )}
              </div>
            ) : (
              <div className="var-popover-value-row">
                <pre className="var-popover-value">{variable.value}</pre>
                {variable.secret && (
                  <button type="button" className="var-popover-link" onClick={() => setRevealSecret(false)}>
                    Ocultar
                  </button>
                )}
              </div>
            )}
            {variable.overriddenScopes && variable.overriddenScopes.length > 0 && (
              <p className="var-popover-note">
                Sobrescreve: {variable.overriddenScopes.map(s => scopeLabel(s)).join(", ")}
              </p>
            )}
          </div>
          <div className="var-popover-actions">
            <button type="button" className="var-popover-primary" onClick={onStartEdit}>
              {variable.found ? "Editar" : "Criar variável"}
            </button>
            {variable.found && variable.value !== "" && (
              <button type="button" onClick={handleCopy}>
                {copied ? "Copiado!" : "Copiar"}
              </button>
            )}
            {savedNotice && (
              <span className="var-popover-saved" role="status">
                Salvo
              </span>
            )}
          </div>
        </>
      ) : (
        <div className="var-popover-edit">
          {!variable.found ? (
            <label className="var-popover-label">
              Escopo
              <select
                aria-label="Escopo da variável"
                value={draftScope}
                onChange={event => setDraftScope(event.target.value as VariableScope)}
              >
                {hasActiveEnvironment && (
                  <option value="environment">Ambiente ({activeEnvironmentName || "Ativo"})</option>
                )}
                {hasCollection && (
                  <option value="collection">Collection ({collectionName || "Atual"})</option>
                )}
                <option value="global">Global</option>
              </select>
            </label>
          ) : (
            <p className="var-popover-note">
              Editando em <strong>{scopeLabel(variable.scope!, variable.scopeName)}</strong>
              {!variable.enabled ? " (será ativada ao salvar)" : ""}
            </p>
          )}
          <div className="var-popover-edit-row">
            <input
              ref={editInputRef}
              aria-label={`Valor de ${variable.key}`}
              type={draftSecret && !revealEdit ? "password" : "text"}
              placeholder="Valor da variável"
              value={draftValue}
              onChange={event => setDraftValue(event.target.value)}
              onKeyDown={event => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void handleSave();
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  onCancelEdit();
                }
              }}
            />
            {draftSecret && (
              <button type="button" className="var-popover-link" onClick={() => setRevealEdit(v => !v)}>
                {revealEdit ? "Ocultar" : "Mostrar"}
              </button>
            )}
          </div>
          <label className="var-popover-check">
            <input
              type="checkbox"
              checked={draftSecret}
              onChange={event => setDraftSecret(event.target.checked)}
            />{" "}
            Segredo
          </label>
          {saveError && <p className="var-popover-error">{saveError}</p>}
          <div className="var-popover-actions">
            <button type="button" className="var-popover-primary" disabled={saving} onClick={() => void handleSave()}>
              {saving ? "Salvando..." : "Salvar"}
            </button>
            <button type="button" disabled={saving} onClick={onCancelEdit}>
              Cancelar
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
