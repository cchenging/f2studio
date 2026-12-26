/* ------------------------------------------------------------------
 * browser fallback store (vite dev / preview 无 Tauri 时可用)
 * ------------------------------------------------------------------ */

import type { AssetView } from "../api";

export const LS_KEY = "f2studio.mockdb.v1";
export type MockDb = Record<string, Record<string, unknown>[]>;
export function loadMock(): MockDb {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) return JSON.parse(raw) as MockDb;
  } catch {
    /* ignore */
  }
  return {};
}
export function saveMock(db: MockDb) {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(db));
  } catch {
    /* ignore */
  }
}
/* ---- browser preview：假出图通路（只在本机 dev / preview 生效） ---- */
export const mockSleep = (ms: number) => new Promise<void>((res) => setTimeout(res, ms));
export function mockParseViews(raw: unknown): AssetView[] {
  if (Array.isArray(raw)) return raw as AssetView[];
  const text = String(raw ?? "").trim();
  if (!text) return [];
  try {
    const v = JSON.parse(text);
    if (Array.isArray(v)) return v as AssetView[];
    if (v && Array.isArray((v as { views?: AssetView[] }).views)) return (v as { views: AssetView[] }).views;
  } catch {
    /* ignore */
  }
  return [];
}
export function mockImagePath(name: string, key: string): string {
  return "mock://" + encodeURIComponent(name) + "/" + encodeURIComponent(key);
}
