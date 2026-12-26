import { RowMeta, TaskRow } from "./types";
import { TYPE_LABEL, VIEW_LABEL, WC_FIELD, WC_RES } from "./labels";
import { reqOf } from "./resolve";
import { cn } from "../../../lib/utils";
import type { WorkingChange } from "../../../lib/api";

/**
 * 变更内容一律按「纯文本」展示：只做字符串截断（超过 80 字加省略号），
 * 绝不 JSON.parse —— old_text / new_text 可能是任意正文，解析失败会白屏。
 */
export function clipText(s?: string | null): string {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  if (!t) return "（空）";
  return t.length > 80 ? `${t.slice(0, 80)}…` : t;
}

export function wcScope(c: WorkingChange): string {
  const rt = String(c.resource_type ?? "");
  const rid = String(c.resource_id ?? "");
  const res = WC_RES[rt] ?? (rt || "变更");
  const field = WC_FIELD[String(c.field ?? "")] ?? String(c.field ?? "");
  const tail = rid ? ` #${rid.slice(-6)}` : "";
  return field ? `${res}${tail} · ${field}` : `${res}${tail}`;
}

/** 产物只显示文件名（路径太长会把整行挤爆），完整路径挂 title / 详情里 */
export function baseName(p?: string | null): string {
  const s = String(p ?? "").trim();
  if (!s) return "";
  const cut = Math.max(s.lastIndexOf("/"), s.lastIndexOf("\\"));
  return cut >= 0 ? s.slice(cut + 1) : s;
}

/** 通道 · 模型：没记通道（本地合成/旧任务）时给个明确占位，不留一列空白 */
export function channelText(row: TaskRow): string {
  const provider = String(row.provider ?? "").trim();
  const model = String(row.model ?? "").trim();
  if (!provider && !model) return "未记录";
  if (!provider) return model;
  if (!model || model === provider) return provider;
  return `${provider} · ${model}`;
}

/** 作用域：资产类任务显示「项目级 · 角色:林渡 · 正面」，镜头类显示「第 N 集 · 第 M 镜」 */
export function scopeTextOf(row: TaskRow, assetNames: Record<string, string>, resolved: Map<string, RowMeta>): string {
  const req = reqOf(row);
  if (req && req.asset_id) {
    const name = assetNames[String(req.asset_id)] || String(req.asset_id).slice(-6);
    const type = TYPE_LABEL[String(req.asset_type ?? "")] ?? "资产";
    const view = VIEW_LABEL[String(req.view ?? "")] ?? (req.view ? String(req.view) : "整资产");
    return `项目级 · ${type}:${name} · ${view}`;
  }
  const m = resolved.get(row.id);
  const sid = String(row.scope_shot_id ?? row.shot_id ?? "");
  const parts: string[] = [];
  if (m?.episodeNo) parts.push(`第${m.episodeNo}集`);
  const shotNo = m?.shotNo ?? 0;
  if (shotNo) {
    parts.push(`第${shotNo}镜`);
  } else if (sid) {
    parts.push(`镜头 ${sid.slice(-6)}`);
  } else if (String(row.kind ?? "") === "compose") {
    parts.push("整集");
  }
  return parts.length ? parts.join(" · ") : "—";
}

/** tab 选中态：底色 + 环，选中与未选中一眼可分 */
export function tabClass(on: boolean): string {
  return cn(
    "f2-focus inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-body font-medium transition-colors",
    on ? "bg-ember-500/15 text-ink-100" : "text-ink-400 hover:bg-ink-850 hover:text-ink-200",
  );
}

/** 范围选择器（Segment 按钮组） */
export function segClass(on: boolean): string {
  return cn(
    "f2-focus rounded px-2 py-1 text-micro transition-colors",
    on ? "bg-ember-500/15 text-ink-100" : "text-ink-400 hover:bg-ink-850 hover:text-ink-200",
  );
}

/** 任务实际耗时（秒）：起止都齐全才算得出，否则返回 null（不猜） */
export function durSec(row: TaskRow): number | null {
  const s = row.started_at ?? row.created_at;
  const e = row.finished_at;
  if (!s || !e) return null;
  const t0 = Date.parse(s);
  const t1 = Date.parse(e);
  if (!Number.isFinite(t0) || !Number.isFinite(t1) || t1 < t0) return null;
  return Math.round((t1 - t0) / 1000);
}

export function fmtSecs(sec: number): string {
  return sec >= 60 ? `${Math.floor(sec / 60)}m${sec % 60}s` : `${sec}s`;
}
