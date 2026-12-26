import { invoke, TAURI } from "../core";
import type { AssetFrameFit, AssetPhoto, AssetReadiness, EpisodeAssetReadiness, ID, Row } from "../types";
import { assertWritable } from "../../readonly";
import { errText, markError, markSaved, markSaving } from "../../saveStatus";

export interface AppInfo {
  name: string;
  en_name: string;
  short_name: string;
  version: string;
  db_path: string;
  runtime: string;
  /** G-07：同一 project.db 被另一实例占用时，本实例为只读 */
  read_only?: boolean;
  owner?: string;
  lock_path?: string;
  hint?: string;
}

/** G-16 诊断包：一键导出日志尾部 / 版本信息 / 脱敏通道清单 / 最近失败任务 */
export interface DiagExportResult {
  ok: boolean;
  path: string;
  bytes: number;
  entries: { name: string; bytes: number }[];
  log_lines: number;
  providers: number;
  failed_jobs: number;
}

/** G-15 环境体检：后端回传的原始事实（中文结论与修复动作在前端 lib/envcheck.ts 统一生成） */
export interface EnvCheckFacts {
  ffmpeg?: { ok?: boolean; version?: string; path?: string; error?: string } | null;
  ffprobe?: { ok?: boolean; version?: string; path?: string; error?: string } | null;
  disk?: { ok?: boolean; drive?: string; free_bytes?: number; total_bytes?: number; error?: string } | null;
  db?: { ok?: boolean; bytes?: number; integrity?: string; error?: string; busy?: boolean } | null;
  checked_at?: string;
}

export const base = {
  info: () => invoke<AppInfo>("app_info"),

  /** G-15 环境体检：只读检查 ffmpeg/ffprobe、磁盘剩余、project.db 完整性 */
  envCheck: () => invoke<EnvCheckFacts>("env_check"),

  /** G-16：生成诊断包 zip，返回路径与条目摘要（只读操作，只读实例也能导） */
  diagnosticExport: () => invoke<DiagExportResult>("diagnostic_export"),

  /**
   * 外部公开接口直取（返回原始文本）。
   *
   * 走 Rust 侧 reqwest：webview 的 fetch 无法设置 User-Agent，且公开榜单接口不返回
   * CORS 头，前端直连必失败。只在 Tauri 运行时可用；浏览器调试态退化为 fetch，
   * 失败时由调用方回退本地数据。
   */
  async httpGetText(url: string): Promise<string> {
    if (TAURI) return invoke<string>("http_get_json", { url });
    const res = await fetch(url, { headers: { Accept: "application/json, text/plain, */*" } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.text();
  },

  /**
   * 外部公开页面直取（返回 HTML 原文）。
   *
   * 与 httpGetText 的区别：走 Rust 侧 `http_get_text`，Accept 按浏览器文档流协商、
   * 不带别站 Referer，适合抓服务端渲染的榜单页再交给前端正则解析。
   */
  async httpGetHtml(url: string): Promise<string> {
    if (TAURI) return invoke<string>("http_get_text", { url });
    const res = await fetch(url, {
      headers: {
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.7",
      },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.text();
  },

  list<T extends Row>(table: string, parentKey?: string, parentId?: string) {
    return invoke<T[]>("db_list", { table, parent_key: parentKey, parent_id: parentId });
  },

  upsert<T extends Row>(table: string, record: Partial<T>) {
    assertWritable();
    return invoke<T>("db_upsert", { table, record });
  },

  /** 带字段级保存状态的写库：编辑区用 key 订阅「正在保存 / 已保存 / 保存失败」 */
  async upsertTracked<T extends Row>(key: string, table: string, record: Partial<T>) {
    markSaving(key);
    try {
      assertWritable();
      const out = await this.upsert<T>(table, record);
      markSaved(key);
      return out;
    } catch (e) {
      markError(key, errText(e));
      throw e;
    }
  },

  save(table: string, record: Record<string, unknown>) {
    assertWritable();
    return invoke<Row>("db_upsert", { table, record });
  },

  remove(table: string, id: ID) {
    assertWritable();
    return invoke<boolean>("db_delete", { table, id });
  },

  /**
   * 资产列表（角色 / 道具 / 场景），每行额外带就绪状态字段：
   * prompt_ready / casting_adopted / photo_count / ready / missing。
   * 行结构与 `list` 完全一致，只是多了这几个字段。
   */
  assetList<T extends Row>(table: string, projectId?: string) {
    return invoke<(T & AssetReadiness)[]>("asset_list", { table, project_id: projectId ?? null });
  },

  /**
   * 分镜门禁：本集分镜关联角色的就绪状态。
   * 未就绪角色在 `not_ready` 里列名，`blocked` 决定批量出图前是否需要确认。
   */
  episodeAssetReadiness: (episodeId: ID) =>
    invoke<EpisodeAssetReadiness>("episode_asset_readiness", { episode_id: episodeId }),

  /** 某资产的全部照片（adopted 在前） */
  assetPhotos: (assetType: string, assetId: string) =>
    invoke<AssetPhoto[]>("asset_photos", { asset_type: assetType, asset_id: assetId }),

  /**
   * 构图自检：这张图里的人物有没有整身入画。
   * 纯像素统计，不消耗模型调用；用来在挑图阶段直接标出「疑似裁切」。
   */
  assetFrameFit: (path: string) => invoke<AssetFrameFit>("asset_frame_fit", { path }),

  /**
   * 把某张照片设为该资产的参考图（同资产只留一张 adopted）。
   * 传 photoId 精确指定；或传 path（路径不在表里会先入表，生成图 / 手工参考图都能走）。
   * 角色会同时回写 casting_ref，兼容老读取路径。
   */
  assetPhotoAdopt: (
    assetType: string,
    assetId: string,
    opts: { photoId?: string; path?: string; projectId?: string },
  ) =>
    invoke<{ ok: boolean; photo: AssetPhoto; adopted_path: string; created: boolean }>("asset_photo_adopt", {
      asset_type: assetType,
      asset_id: assetId,
      photo_id: opts.photoId ?? null,
      path: opts.path ?? null,
      project_id: opts.projectId ?? null,
    }),

  /**
   * 「有图就默认一张」：该资产每个视角若还没有 adopted，自动把该视角最新一张设为 adopted。
   * 已有 adopted 的视角不动；幂等。
   */
  assetPhotoEnsureAdopted: (assetType: string, assetId: string) =>
    invoke<{
      ok: boolean;
      adopted: number;
      filled: { view_key: string; photo_id: string; path: string }[];
      adopted_path: string;
    }>("asset_photo_ensure_adopted", {
      asset_type: assetType,
      asset_id: assetId,
    }),

  /**
   * 删除候选图：表行软删（留审计），文件默认真删但从磁盘移除的只限本项目 data 目录内的图。
   * 删掉的若是当前参考图基准，会同时清空 casting_ref（返回值 base_cleared 可提示）。
   */
  assetPhotoDelete: (assetType: string, assetId: string, photoIds: string[], deleteFile = true) =>
    invoke<{
      ok: boolean;
      deleted: number;
      files_removed: number;
      kept_files: string[];
      base_cleared: boolean;
    }>("asset_photo_delete", {
      asset_type: assetType,
      asset_id: assetId,
      photo_ids: photoIds,
      delete_file: deleteFile,
    }),
};
