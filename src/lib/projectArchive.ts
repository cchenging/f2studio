// NF-08 项目归档与解档 · 前端纯函数（与 src-tauri/src/project_archive.rs 同口径）。
// 纯本地：复用现有备份/移植能力，不调外部模型、不新增依赖、不写业务表。

export interface ArchiveResult {
  ok: boolean;
  format: string;
  version: number;
  path: string;
  dir: string;
  bytes: number;
  project_count: number;
  source_db: string;
  source_kept: boolean;
  moved: boolean;
  message: string;
}

export interface UnarchiveResult {
  ok: boolean;
  format: string;
  version: number;
  archive: string;
  dest_dir: string;
  dest_db: string;
  project_count: number;
  archive_project_count: number;
  archive_updated_at: string;
  assets_copied: number;
  assets_skipped: number;
  exports_copied: number;
  exports_skipped: number;
  overwritten: boolean;
  message: string;
}

/** 归档结果摘要：「3 个项目 · 12.4 MB · 已校验项目数一致」。不显示文件名。 */
export function archiveSummary(r: ArchiveResult | null | undefined): string {
  if (!r) return "";
  if (!r.ok) return "归档失败";
  const size = fmtBytes(r.bytes);
  return `${r.project_count} 个项目 · ${size} · 已校验项目数一致`;
}

/** 解档结果摘要：「已还原 3 个项目（素材 8、成片 2）」+ 没有覆盖既有工程的提示。 */
export function unarchiveSummary(r: UnarchiveResult | null | undefined): string {
  if (!r) return "";
  if (!r.ok) return "解档失败";
  const media = `素材 ${r.assets_copied} 个、成片 ${r.exports_copied} 个`;
  return `已还原 ${r.project_count} 个项目（${media}），未覆盖既有工程`;
}

/** 字节数 → 人读大小（B / KB / MB），与后端 fmt_bytes 同口径。 */
export function fmtBytes(n: number): string {
  const v = Math.max(0, Number(n) || 0);
  const KB = 1024;
  if (v < KB) return `${v} B`;
  const mb = v / KB / KB;
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${(v / KB).toFixed(1)} KB`;
}

/** 归档是否安全（原数据保留、未搬移），用于界面提示「不删原数据」。 */
export function archiveKeptSource(r: ArchiveResult | null | undefined): boolean {
  return !!r && r.ok && r.source_kept === true && r.moved === false;
}

/** 解档是否发生了覆盖（正常应为 false；只有后端明确 true 才提示）。 */
export function unarchiveOverwrote(r: UnarchiveResult | null | undefined): boolean {
  return !!r && r.overwritten === true;
}

/** 归档文件名可读形态（只展示扩展名与格式标签，不暴露全路径）。 */
export function archiveKindLabel(r: ArchiveResult | null | undefined): string {
  if (!r) return "";
  const p = String(r.path ?? "").trim();
  return p.endsWith(".db") ? "单文件归档（.db）" : "单文件归档";
}
