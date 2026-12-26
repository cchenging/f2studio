import type { AudiencePreviewResult } from "../../audiencePreview";
import type { ShotDiffResult, VersionBrief } from "../../versionDiff";
import { invoke } from "../core";
import type { Episode, ID, ScriptVersion, ShotSceneBindResult } from "../types";

export const script = {
  /**
   * 剧本历史版本：落一条快照。后端做「内容没变不新建行」，只在
   * 手动保存 / 定稿 / AI 覆盖正文 / 恢复前备份 这几处调，不做逐键 autosave。
   */
  scriptVersionSave: (input: {
    projectId: ID;
    episodeId: ID;
    outline?: string;
    script?: string;
    kind?: "working" | "draft" | "history";
    source?: "manual_save" | "autosave" | "lock" | "ai_generate" | "import" | "restore_backup";
    title?: string;
    note?: string;
    episodeNo?: number;
  }) =>
    invoke<ScriptVersion>("script_version_save", {
      project_id: input.projectId,
      episode_id: input.episodeId,
      outline: input.outline ?? null,
      script: input.script ?? null,
      kind: input.kind ?? null,
      source: input.source ?? null,
      title: input.title ?? null,
      note: input.note ?? null,
      episode_no: input.episodeNo ?? null,
    }),

  /** 列某集的版本：`{ total, items }`，items 按时间倒序，供抽屉「加载更多」分页 */
  scriptVersionList: (episodeId: ID, opts?: { limit?: number; offset?: number }) =>
    invoke<{ total: number; items: ScriptVersion[] }>("script_version_list", {
      episode_id: episodeId,
      limit: opts?.limit ?? null,
      offset: opts?.offset ?? null,
    }),

  /** 恢复某版本：先备份当前正文（restore_backup），再写回剧集，两个方向都可逆 */
  scriptVersionRestore: (versionId: ID) =>
    invoke<{ episode: Episode; backup_id: string }>("script_version_restore", {
      version_id: versionId,
    }),

  /** 删除某条版本（物理删除，只动版本不动剧集正文） */
  scriptVersionDelete: (versionId: ID) =>
    invoke<boolean>("script_version_delete", { version_id: versionId }),

  /** NF-11 版本对比：两个 `script_version` 并排 diff（行级 + 镜头级高亮） */
  versionDiffScript: (aId: ID, bId: ID) =>
    invoke<ShotDiffResult>("version_diff_script", { a_id: aId, b_id: bId }),

  /** NF-11 版本对比：分镜两版镜头级 diff（a / b 可为版本 id 或 "current"） */
  versionDiffShots: (episodeId: ID, a: string, b: string) =>
    invoke<ShotDiffResult>("version_diff_shots", { episode_id: episodeId, a, b }),

  /** NF-11 版本对比：列可选版本（只列本集，避免跨集比较） */
  versionDiffCandidates: (episodeId: ID) =>
    invoke<{ ok: boolean; episode_id: string; items: VersionBrief[]; total: number }>(
      "version_diff_candidates",
      { episode_id: episodeId },
    ),

  /** G-30：观众视角预演（纯本地启发式评分与中文改进建议） */
  audiencePreview: (script: string, shots?: Array<Record<string, unknown>>) =>
    invoke<AudiencePreviewResult>("audience_preview", { script, shots: shots ?? [] }),

  /**
   * P7-6 场景绑定：写 `shot.scene_id`。`locationId` 传空串表示解绑。
   * 绑了之后 `refimage` 取场景参考图就走 scene_id，不再靠文案猜。
   */
  shotSceneBind: (shotId: ID, locationId: ID | "") =>
    invoke<ShotSceneBindResult>("shot_scene_bind", {
      shot_id: shotId,
      location_id: locationId,
    }),
};
