import { expect, it } from "vitest";
import {
  clampEditorHeight,
  clampSidebarWidth,
  DEFAULT_EDITOR_HEIGHT,
  DEFAULT_SIDEBAR_WIDTH,
  MAX_EDITOR_HEIGHT,
  MAX_SIDEBAR_WIDTH,
  MIN_EDITOR_HEIGHT,
  MIN_SIDEBAR_WIDTH
} from "./layout-resize";

it("limita a largura da sidebar dentro dos limites mínimo, máximo e de viewport", () => {
  expect(clampSidebarWidth(100)).toBe(MIN_SIDEBAR_WIDTH);
  expect(clampSidebarWidth(900)).toBe(MAX_SIDEBAR_WIDTH);
  expect(clampSidebarWidth(420)).toBe(420);
  expect(clampSidebarWidth(420.6)).toBe(421);
  expect(clampSidebarWidth(600, 820)).toBe(460);
  expect(clampSidebarWidth(500, 500)).toBe(MIN_SIDEBAR_WIDTH);
  expect(clampSidebarWidth(Number.NaN)).toBe(DEFAULT_SIDEBAR_WIDTH);
  expect(clampSidebarWidth(Number.POSITIVE_INFINITY, 1200)).toBe(DEFAULT_SIDEBAR_WIDTH);
});

it("limita a altura do editor de requisição dentro dos limites", () => {
  expect(clampEditorHeight(40)).toBe(MIN_EDITOR_HEIGHT);
  expect(clampEditorHeight(1200)).toBe(MAX_EDITOR_HEIGHT);
  expect(clampEditorHeight(280.4)).toBe(280);
  expect(clampEditorHeight(Number.NaN)).toBe(DEFAULT_EDITOR_HEIGHT);
  expect(clampEditorHeight(Number.NEGATIVE_INFINITY)).toBe(DEFAULT_EDITOR_HEIGHT);
});
