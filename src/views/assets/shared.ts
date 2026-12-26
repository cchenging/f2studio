/**
 * 美术组共享层：类型、常量与纯函数（从 AssetsView 抽出，逻辑零改动）。
 */
import type { Row } from "../../lib/api";

export type Kind = "location" | "prop";

/** 筛选 chips 的取值：人物 + 两类资产 + 就绪状态（只列数据真实支持的类别） */
export type CatKey = "all" | Kind | "character" | "ready" | "missing" | "bgm";

/** 角色表只读投影：本页不做定妆编辑，卡片点击回「角色与场景」 */
export interface CharRow extends Row {
  name?: string;
  appearance?: string;
  adopted_path?: string;
  casting_ref?: string;
}

export const KINDS: { key: Kind; label: string; noun: string }[] = [
  { key: "location", label: "场景", noun: "场景" },
  { key: "prop", label: "道具", noun: "道具" },
];

export function nounOf(kind: Kind) {
  return KINDS.find((k) => k.key === kind)?.noun ?? "条目";
}

/** location / prop 两表通用的行结构：库列 + asset_list 附带的就绪字段 */
export interface AssetRow extends Row {
  project_id?: string | null;
  name?: string;
  appearance?: string;
  /** 场景：氛围基调 */
  atmosphere?: string;
  /** 道具：功能用途 */
  func_desc?: string;
  sheet_prompt?: string;
  appearance_hash?: string;
  /* —— asset_list 附带就绪字段（不落库） —— */
  prompt_ready?: boolean;
  casting_adopted?: boolean;
  photo_count?: number;
  ready?: boolean;
  adopted_path?: string;
  missing?: ("prompt" | "casting")[];
}

/** 本页的就绪四要素：名称 / 设定 / 提示词 / 已采用图 */
export function readinessParts(r: AssetRow, kind: Kind) {
  const extra = kind === "location" ? r.atmosphere : r.func_desc;
  return {
    name: String(r.name ?? "").trim().length > 0,
    setting: String(r.appearance ?? "").trim().length > 0 && String(extra ?? "").trim().length > 0,
    prompt: String(r.sheet_prompt ?? "").trim().length > 0,
    img: Boolean(String(r.adopted_path ?? "").trim()),
  };
}

export function isReady(r: AssetRow, kind: Kind) {
  const p = readinessParts(r, kind);
  return p.name && p.setting && p.prompt && p.img;
}

export function settingOf(r: AssetRow, kind: Kind) {
  return String(kind === "location" ? r.atmosphere : r.func_desc ?? "").trim();
}

export function errText(e: unknown) {
  return e instanceof Error ? e.message : String(e);
}

/** SQLite 时间戳（YYYY-MM-DD HH:MM:SS）→ 「MM-DD HH:mm」；解析不了就原样返回 */
export function fmtTime(s?: string | null) {
  const raw = String(s ?? "").trim();
  if (!raw) return "—";
  const d = new Date(raw.includes("T") ? raw : raw.replace(" ", "T"));
  if (Number.isNaN(d.getTime())) return raw;
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function gotoWorkspace(key: string) {
  window.dispatchEvent(new CustomEvent("f2-goto", { detail: key }));
}

/** 提示词建议区间（任务书口径）：110–190 字 */
export const PROMPT_MIN = 110;
export const PROMPT_MAX = 190;

export interface Draft {
  name: string;
  appearance: string;
  extra: string;
  sheet_prompt: string;
}

export const EMPTY_DRAFT: Draft = { name: "", appearance: "", extra: "", sheet_prompt: "" };
