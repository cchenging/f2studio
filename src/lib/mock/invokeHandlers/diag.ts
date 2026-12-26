import { loadMock } from "../db";

/**
 * G-16 诊断包：浏览器预览态的占位实现。
 * 不落盘、不生成真 zip，只按后端同一口径返回条目摘要，让设置页交互可走通。
 */
export function hitDiag<T>(cmd: string): Promise<T> | null {
  if (cmd !== "diagnostic_export") return null;
  const db = loadMock();
  const jobs = db["job"] ?? [];
  const failed = jobs.filter((r) => {
    const st = String(r.status ?? "");
    const gone = String(r.deleted_at ?? "").trim() !== "";
    return !gone && (st === "failed" || st === "action_required");
  });
  const failedCount = Math.min(failed.length, 20);
  const providers = (db["provider_config"] ?? []).length;
  const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
  const entries = [
    { name: "README.txt", bytes: 820 },
    { name: "info.json", bytes: 640 },
    { name: "providers.json", bytes: Math.max(2, providers * 220) },
    { name: "failed_jobs.json", bytes: Math.max(2, failedCount * 420) },
    { name: "log_tail.txt", bytes: 1200 },
  ];
  const bytes = entries.reduce((n, e) => n + e.bytes, 0) + 380;
  return Promise.resolve({
    ok: true,
    path: `（浏览器预览不落盘）diagnostics/f2studio-diag-${stamp}.zip`,
    bytes,
    entries,
    log_lines: 0,
    providers,
    failed_jobs: failedCount,
  } as unknown as T);
}
