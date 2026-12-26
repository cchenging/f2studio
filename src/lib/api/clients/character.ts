/**
 * G-08 跨集批量下发：把角色当前造型 / 小传 / 音色一次同步到所有引用该角色的镜头。
 * 预览只读统计影响面；执行会落角色字段 + 改写含旧外观锚点的镜头提示词 + 记 working_changes。
 */
import { invoke } from "../core";

export interface CharacterApplyPreview {
  /** 受影响集数（有该角色镜头的集） */
  episodes: number;
  /** 引用该角色的未软删镜头总数 */
  shots: number;
  /** 提示词含旧外观锚点、会被改写的镜头数 */
  rewritten: number;
  /** 不含旧锚点、跳过改写的镜头数 */
  skipped: number;
  /** 角色字段相对库里有变化 */
  char_changed: boolean;
  changed_fields: string[];
  old_anchor: string;
  old_anchors: string[];
  new_anchor: string;
  /** 角色字段或镜头提示词至少一处会变 */
  needs_change: boolean;
}

export interface CharacterApplyResult {
  ok: boolean;
  change_id?: string;
  episodes?: number;
  shots?: number;
  rewritten?: number;
  skipped?: number;
  char_changed?: boolean;
  changed_fields?: string[];
  summary?: string;
  message?: string;
  preview?: CharacterApplyPreview;
}

export interface CharacterApplyUndoResult {
  ok: boolean;
  conflict?: boolean;
  message?: string;
  character_id?: string;
  restored_shots?: number;
}

export const character = {
  /** 预览影响面：仅统计，不写库 */
  characterApplyPreview: (input: { projectId: string; characterId: string; patch: Record<string, unknown> }) =>
    invoke<CharacterApplyPreview>("character_apply_preview", {
      project_id: input.projectId,
      character_id: input.characterId,
      patch: input.patch,
    }),

  /** 执行跨集下发：落角色字段、改写镜头提示词、记一条台账 */
  characterApplyAll: (input: { projectId: string; characterId: string; patch: Record<string, unknown> }) =>
    invoke<CharacterApplyResult>("character_apply_all", {
      project_id: input.projectId,
      character_id: input.characterId,
      patch: input.patch,
    }),

  /** 整体撤销一次下发（按台账旧值快照回写角色与镜头） */
  characterApplyUndo: (changeId: string) =>
    invoke<CharacterApplyUndoResult>("character_apply_undo", { change_id: changeId }),
};
