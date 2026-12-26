import type { CandidateRankResult } from "../../candidateRank";
import type { CrossAssetItem, CrossAssetListResult } from "../../crossAssets";
import type { AssetUsageGroup, AssetUsageOverview } from "../../assetUsage";
import type { ArchiveResult, UnarchiveResult } from "../../projectArchive";
import type {
  FailedSampleArchiveResult,
  FailedSampleDeleteResult,
  FailedSampleList,
} from "../../failedSample";
import type { Project, Shot, ShotAsset } from "../types";
import { invoke } from "../core";

export const project = {
  // ---------------------------------------------------------------------------
  // G-04 回收站：删项目 = 挪进回收站，不是真删
  // ---------------------------------------------------------------------------

  /** 回收站里的项目（deleted_at 非空，最近删的在前） */
  projectTrashList: () => invoke<Project[]>("project_trash_list"),

  /** 移入回收站：行还在，集/镜头/资产一个不删；已在回收站时返回 false */
  projectSoftDelete: (id: string) => invoke<boolean>("project_soft_delete", { id }),

  /** 从回收站恢复：只清 deleted_at，返回是否真的改了行 */
  projectRestore: (id: string) => invoke<boolean>("project_restore", { id }),

  /**
   * 永久删除：真删项目行并连带子表，只能在回收站内调用。
   * 返回每张表删了多少行，界面据此报数。
   */
  projectPurge: (id: string) =>
    invoke<{ ok: boolean; id: string; deleted: [string, number][] }>("project_purge", { id }),
  // ---------------------------------------------------------------------------
  // G-03 项目词典：style_terms / appearance_terms / rewrite_rules / banned_terms
  // ---------------------------------------------------------------------------

  /** 读项目词典；空 / 坏 JSON 由后端回落为 {} */
  glossaryGet: (projectId: string) => invoke<Record<string, unknown>>("glossary_get", { project_id: projectId }),

  /** 写整份项目词典（入参必须是对象），返回落库后的对象 */
  glossarySet: (projectId: string, glossary: Record<string, unknown>) =>
    invoke<Record<string, unknown>>("glossary_set", { project_id: projectId, glossary }),

  /** 镜头候选产物列表（新的在前，含 adopted 标记） */
  shotAssetsList: (shotId: string) => invoke<ShotAsset[]>("shot_assets_list", { shot_id: shotId }),

  /** 显式采用某个候选：更新 shot.image_path / adopted_from_task_id */
  shotAssetAdopt: (assetId: string) => invoke<{ ok: boolean; kind: string; path: string; shot: Shot }>("shot_asset_adopt", {
    asset_id: assetId,
  }),

  // ---------------------------------------------------------------------------
  // 可移植工程（PRD §5.3）：导出时把绝对路径转相对，换机器后一键还原
  // ---------------------------------------------------------------------------

  /** 导出可移植工程（只改副本，不碰运行库） */
  projectExportMovable: () =>
    invoke<{
      path: string;
      dir: string;
      media_dir: string;
      bytes: number;
      db_bytes: number;
      asset_files: number;
      export_files: number;
      converted: number;
      root: string;
      message: string;
    }>("project_export_movable"),

  /** 把库里的相对路径按当前工程根还原成绝对（换机器后显式执行） */
  projectPathsAbsolutize: () =>
    invoke<{ ok: boolean; converted: number; root: string; errors: string[]; message: string }>(
      "project_paths_absolutize",
    ),

  /** 只读统计：有多少绝对路径 / 相对路径 */
  projectPathsReport: () => invoke<{ absolute: number; relative: number }>("project_paths_report"),

  // ---------------------------------------------------------------------------
  // G-23 模板与预设包（PRD 6.4）：项目模板 JSON 导出/导入
  // ---------------------------------------------------------------------------

  /** 导出项目模板（风格 + 设定骨架 + 分镜模板 + 技能偏好） */
  templatePackExport: (projectId: string, skillPrefs: Record<string, unknown>) =>
    invoke<{
      ok: boolean;
      path: string;
      format: string;
      version: number;
      counts: { characters: number; locations: number; props: number; shots: number };
      message: string;
    }>("template_pack_export", { project_id: projectId, skill_prefs: skillPrefs }),

  /** 导入项目模板：新建项目，不覆盖既有数据；技能偏好回传前端落地 */
  templatePackImport: (path: string) =>
    invoke<{
      ok: boolean;
      project_id: string;
      title: string;
      episode_id: string | null;
      counts: { characters: number; locations: number; props: number; shots: number };
      skill_prefs: Record<string, unknown>;
      message: string;
    }>("template_pack_import", { path }),

  // G-28：一句话单镜返工（只重建该镜提示词；出图由前端随后单镜调用 imageGenerate）
  shotReworkPrompt: (shotId: string, instruction: string) =>
    invoke<{
      ok: boolean;
      shot_id: string;
      instruction: string;
      overrides: Record<string, unknown>;
      fields: string[];
      prompt: string;
      written: boolean;
      skipped: string;
      message: string;
    }>("shot_rework_prompt", { shot_id: shotId, instruction }),

  // G-27：零确认串跑后的集中待返工清单（镜头号 + 原因 + 建议动作）
  autoTakeReworkReport: (episodeId: string) =>
    invoke<{
      ok: boolean;
      episode_id: string;
      count: number;
      items: Array<{ shot_no: string; reason: string; advice: string }>;
      text: string;
      note: string;
    }>("auto_take_rework_report", { episode_id: episodeId }),

  // G-25：审片反馈清单（复用工程包传递路径，无账号/权限/同步）
  reviewFeedbackExport: (projectId: string, episodeId?: string) =>
    invoke<{
      ok: boolean;
      json_path: string;
      txt_path: string;
      count: number;
      items: Array<{ shot_no: string; timecode: string; status: string; note: string }>;
      share_text: string;
      message: string;
    }>("review_feedback_export", { project_id: projectId, episode_id: episodeId ?? null }),

  reviewFeedbackImport: (projectId: string, path: string) =>
    invoke<{ ok: boolean; applied: number; unmatched: number; message: string }>(
      "review_feedback_import",
      { project_id: projectId, path },
    ),

  /** G-29：候选自动选优（纯本地确定性打分，后端读真实文件算清晰度/重复） */
  candidateRank: (items: Array<Record<string, unknown>>) =>
    invoke<CandidateRankResult>("candidate_rank", { items }),

  /**
   * 打开工程包（C-06 / O-08）：把导出的 portable 目录读回当前库。
   * 素材一并搬进当前工程根，相对路径在导入时直接拼成绝对；撞 id 的项目会换新 id，不覆盖既有数据。
   */
  projectImportMovable: (path: string) =>
    invoke<{
      ok: boolean;
      projects: string[];
      tables: { table: string; copied: number; skipped: number }[];
      copied: number;
      skipped: number;
      root: string;
      dir: string;
      files: { copied: number; skipped: number; assets_copied: number; exports_copied: number };
      message: string;
    }>("project_import_movable", { path }),

  /** G-31：跨项目资产清单（本地 JSON，启动时读种子；纯本地） */
  crossAssetList: (kind?: string, query?: string) =>
    invoke<CrossAssetListResult>("cross_asset_list", { kind: kind ?? "all", query: query ?? "" }),

  /** G-31：新增/更新一条可复用资产 */
  crossAssetUpsert: (item: CrossAssetItem) =>
    invoke<{ ok: boolean; updated: boolean; item: CrossAssetItem; total: number; path: string }>(
      "cross_asset_upsert",
      { item },
    ),

  /** G-31：按 id 删除一条资产（只删清单条目，不碰源文件） */
  crossAssetDelete: (id: string) =>
    invoke<{ ok: boolean; deleted: string; total: number; path: string }>("cross_asset_delete", { id }),

  // ---------------------------------------------------------------------------
  // NF-05 角色 / 道具「已用 / 未用」标记（PRD 7.4）：纯本地扫 shot.character_ids / prop_ids
  // ---------------------------------------------------------------------------

  /** 某类资产（character / prop）的已用/未用台账：引用镜数、集数 + 未用单独归组 */
  assetUsageList: (kind: "character" | "prop", projectId?: string) =>
    invoke<AssetUsageGroup>("asset_usage_list", { kind, project_id: projectId ?? "" }),

  /** 角色 + 道具两类一次取回（台账一屏呈现） */
  assetUsageOverview: (projectId?: string) =>
    invoke<AssetUsageOverview>("asset_usage_overview", { project_id: projectId ?? "" }),

  // ---------------------------------------------------------------------------
  // NF-08 项目归档与解档（PRD 7.4）：单文件归档 / 还原到指定位置
  // ---------------------------------------------------------------------------

  /** 一键归档：把当前工程库打成单文件归档包（不删原数据） */
  projectArchive: () => invoke<ArchiveResult>("project_archive"),

  /** 解档：把归档包还原到指定位置（目标已有工程时拒绝覆盖） */
  projectUnarchive: (archivePath: string, destDir: string) =>
    invoke<UnarchiveResult>("project_unarchive", { archive_path: archivePath, dest_dir: destDir }),

  // ---------------------------------------------------------------------------
  // NF-10 失败样本保留（PRD 7.4）：失败请求的提示词 + 原始报文脱敏归档到本地，
  // 支持用原参数一键重试（重试走已有的 task_retry）。
  // ---------------------------------------------------------------------------

  /** 归档失败样本：jobId 为空归档全部当前失败任务，给 jobId 只归档那一条 */
  failedSampleArchive: (jobId?: string) =>
    invoke<FailedSampleArchiveResult>("failed_sample_archive", { job_id: jobId ?? "" }),

  /** 读本地失败样本清单（只读） */
  failedSampleList: () => invoke<FailedSampleList>("failed_sample_list"),

  /** 删除一条样本（只删清单条目，不碰 job 表与原始文件） */
  failedSampleDelete: (jobId: string) =>
    invoke<FailedSampleDeleteResult>("failed_sample_delete", { job_id: jobId }),

  // ---------------------------------------------------------------------------
  // 剧组编排（PRD §5.2）：Rust 侧管状态机与事件广播，执行仍由前端 pipeline 负责
  // ---------------------------------------------------------------------------
};
