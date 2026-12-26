/**
 * 提示词体检与重生成、镜头增删改、单镜/整集提示词构建预览：从 StoryboardView 外提。
 *
 * 2026-12-22 P3 拆分：体检返工 / 镜头编辑 / 构建预览分到 shotPromptAudit、shotPromptEdit、
 * shotPromptBuild，本文件只做装配（返回形状不变）。
 */
import { useShotPromptAudit } from "./shotPromptAudit";
import { useShotPromptBuild } from "./shotPromptBuild";
import { useShotPromptEdit } from "./shotPromptEdit";
import type { UseShotPromptDeps } from "./useShotPromptTypes";

export function useShotPrompt(deps: UseShotPromptDeps) {
  const audit = useShotPromptAudit(deps);
  const edit = useShotPromptEdit(deps);
  const build = useShotPromptBuild(deps, { promptOverrides: edit.promptOverrides });

/* ------------------------------------------------------------------ *
 * P7-3 定妆抽屉（T2-1：**按角色聚合**）
 * 同一角色在本集多镜出现时只出现一次，并列出被哪些镜号引用（shotNos）。
 * 数据源：episode_asset_readiness（门禁真源：提示词=prompt_ready，定妆=casting_adopted
 * ＝casting_ref 或照片表 adopted=1）；照片墙展开时才按角色懒加载。
 * 四个操作全部复用现有命令，不新增写语义。
 * ------------------------------------------------------------------ */

  return {
    ...audit,
    ...edit,
    ...build,
  };
}
