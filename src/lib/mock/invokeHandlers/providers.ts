import { loadMock, saveMock } from "../db";
import { mockSkillList, mockSkillPreview } from "../skills";
import type { AssetView, ProviderConfig } from "../../api";

/** mock 分发占位：db/now/a/ensure 与原实现同口径，未命中返回 null 交给下一个 handler */
function ctxOf(args?: Record<string, unknown>) {
  const db = loadMock();
  const now = new Date().toISOString();
  const a = args ?? {};
  const ensure = (t: string) => (db[t] ??= []);
  return { db, now, a, ensure };
}

export function hitProviders<T>(cmd: string, args?: Record<string, unknown>): Promise<T> | null {
  const { db, now, a, ensure } = ctxOf(args);

  if (cmd === "providers_list") {
    return Promise.resolve(ensure("provider_config") as unknown as T);
  }

  if (cmd === "provider_upsert") {
    const cfg = { ...(a.config as ProviderConfig) };
    const rows = ensure("provider_config");
    const idx = rows.findIndex((r) => r.id === cfg.id);
    const masked = cfg.api_key_masked || (cfg.api_key_masked === "" ? "" : "sk-****mock");
    if (idx >= 0) rows[idx] = { ...rows[idx], ...cfg, api_key_masked: masked, updated_at: now };
    else rows.push({ ...cfg, api_key_masked: masked, id: cfg.id || `p_${Date.now()}`, created_at: now, updated_at: now });
    saveMock(db);
    return Promise.resolve(cfg as unknown as T);
  }

  if (cmd === "provider_delete") {
    ensure("provider_config");
    db["provider_config"] = db["provider_config"].filter((r) => r.id !== String(a.id));
    saveMock(db);
    return Promise.resolve(true as unknown as T);
  }

  if (cmd === "skill_list") {
    return Promise.resolve(mockSkillList() as unknown as T);
  }

  if (cmd === "skill_preview") {
    return Promise.resolve(mockSkillPreview(String(a.stage ?? "")) as unknown as T);
  }

  if (cmd === "provider_test") {
    const started = performance.now();
    return new Promise((resolve) =>
      setTimeout(
        () =>
          resolve({
            ok: true,
            message: "浏览器预览模式：跳过真实连通性探测",
            latency_ms: Math.round(performance.now() - started),
          } as unknown as T),
        240,
      ),
    );
  }

  if (cmd === "provider_models" || cmd === "provider_probe") {
    const started = performance.now();
    return new Promise((resolve) =>
      setTimeout(
        () =>
          resolve({
            ok: true,
            message: "浏览器预览模式：跳过真实请求",
            latency_ms: Math.round(performance.now() - started),
            models: [],
          } as unknown as T),
        200,
      ),
    );
  }

  if (cmd === "storage_info") {
    return Promise.resolve({
      ok: true,
      root: "(browser preview)",
      db_path: "(browser preview)",
      exports_dir: "(browser preview)/exports",
      assets_dir: "(browser preview)/assets",
      images_dir: "(browser preview)/assets/images",
      videos_dir: "(browser preview)/assets/videos",
      refs_dir: "(browser preview)/assets/refs",
      default_root: "(browser preview)/data",
      legacy_root: "(browser preview)",
      cfg_path: "(browser preview)/storage.json",
      is_default: true,
      writable: false,
    } as unknown as T);
  }

  if (cmd === "storage_pick_dir") {
    return Promise.reject(new Error("浏览器预览模式无法调起目录选择框，请在桌面版操作"));
  }

  if (cmd === "storage_open") {
    return Promise.resolve(false as unknown as T);
  }

  if (cmd === "storage_set_root" || cmd === "storage_reset_root") {
    return Promise.reject(new Error("浏览器预览模式不支持切换存储位置，请在桌面版操作"));
  }

  if (cmd === "project_backup") {
    // 浏览器预览没有文件系统，不能假装备份成功——直接拒绝并说清原因
    return Promise.reject(new Error("浏览器预览模式无法写磁盘，备份请在桌面版操作"));
  }

  return null;
}
