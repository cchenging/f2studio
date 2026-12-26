import { loadMock } from "../db";
import { mockShotImage, mockAssetImage, mockAssetSheet } from "../assets";
import type { AssetView, ProviderConfig } from "../../api";

/** mock 分发占位：db/now/a/ensure 与原实现同口径，未命中返回 null 交给下一个 handler */
function ctxOf(args?: Record<string, unknown>) {
  const db = loadMock();
  const now = new Date().toISOString();
  const a = args ?? {};
  const ensure = (t: string) => (db[t] ??= []);
  return { db, now, a, ensure };
}

export function hitMedia<T>(cmd: string, args?: Record<string, unknown>): Promise<T> | null {
  const { db, now, a, ensure } = ctxOf(args);

  if (cmd === "ffmpeg_probe") {
    return Promise.resolve({ ok: false, ffmpeg: null, ffprobe: null, hint: "浏览器预览模式：不检测本机 ffmpeg" } as unknown as T);
  }

  if (cmd === "asset_sheet_generate") {
    return mockAssetSheet(String(a.table), String(a.id), (a.views as AssetView[] | null | undefined) ?? null) as unknown as Promise<T>;
  }

  if (cmd === "asset_image_generate") {
    return mockAssetImage(String(a.table), String(a.id)) as unknown as Promise<T>;
  }

  if (cmd === "image_generate") {
    return mockShotImage(String(a.shot_id)) as unknown as Promise<T>;
  }

  if (cmd === "video_generate") {
    return Promise.reject(new Error("浏览器预览模式不支持生视频，请在桌面版操作"));
  }

  if (cmd === "tts_generate") {
    return Promise.reject(new Error("浏览器预览模式不支持配音合成（需要桌面版写库与落盘），请在桌面版操作"));
  }

  if (cmd === "compose_render") {
    return Promise.reject(new Error("浏览器预览模式不支持 ffmpeg 合成，请在桌面版操作"));
  }

  if (cmd === "compose_cancel") {
    // 预览模式根本没有在跑的合成：明确告知，不假装取消成功
    return Promise.reject(new Error("浏览器预览模式没有正在进行的合成"));
  }

  if (cmd === "task_list") {
    // 预览模式没有真实任务队列：返回空表即可，调用方（生成记录页 / 切换防呆）按空处理
    const eid = a.episode_id ? String(a.episode_id) : "";
    const rows = ensure("job")
      .filter((r) => !eid || String(r.scope_episode_id ?? r.episode_id ?? "") === eid)
      .slice()
      .reverse();
    const limit = a.limit ? Number(a.limit) : 0;
    return Promise.resolve((limit > 0 ? rows.slice(0, limit) : rows) as unknown as T);
  }

  if (cmd === "task_cancel" || cmd === "task_retry") {
    // 预览模式没有可执行的任务：直接报「找不到该任务」，避免假装成功
    return Promise.reject(new Error(`浏览器预览模式没有任务队列，${cmd} 无对象`));
  }

  if (cmd === "app_info") {
    return Promise.resolve({
      name: "F2Studio",
      en_name: "frame flow",
      short_name: "f2",
      version: "0.1.0",
      db_path: "(browser preview)",
      runtime: "browser",
      read_only: false,
    } as unknown as T);
  }

  return Promise.reject(new Error(`mock 未实现命令: ${cmd}`));

  return null;
}
