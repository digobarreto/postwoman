export const SIDEBAR_WIDTH_STORAGE_KEY = "postwoman-sidebar-width";
export const EDITOR_HEIGHT_STORAGE_KEY = "postwoman-editor-height";

export const DEFAULT_SIDEBAR_WIDTH = 325;
export const MIN_SIDEBAR_WIDTH = 220;
export const MAX_SIDEBAR_WIDTH = 680;
export const MIN_WORKSPACE_WIDTH = 360;

export const DEFAULT_EDITOR_HEIGHT = 200;
export const MIN_EDITOR_HEIGHT = 120;
export const MAX_EDITOR_HEIGHT = 720;

/** Clamps the collections sidebar width within valid bounds and available viewport width. */
export function clampSidebarWidth(width: number, viewportWidth?: number): number {
  if (!Number.isFinite(width)) return DEFAULT_SIDEBAR_WIDTH;
  const maxForViewport =
    typeof viewportWidth === "number" && Number.isFinite(viewportWidth) && viewportWidth > 0
      ? Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, viewportWidth - MIN_WORKSPACE_WIDTH))
      : MAX_SIDEBAR_WIDTH;
  return Math.round(Math.min(maxForViewport, Math.max(MIN_SIDEBAR_WIDTH, width)));
}

/** Clamps the request editor panel min-height within valid bounds. */
export function clampEditorHeight(height: number): number {
  if (!Number.isFinite(height)) return DEFAULT_EDITOR_HEIGHT;
  return Math.round(Math.min(MAX_EDITOR_HEIGHT, Math.max(MIN_EDITOR_HEIGHT, height)));
}
