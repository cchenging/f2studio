/**
 * 一键批量流水线：把「设定 → 分集规划 → 每集大纲/正文 → 造型定锚 → 参考图候选 → 定妆门控 → 分镜 → 连戏审查 → 出图/生视频」
 * 串成一条可中止、可观察进度的执行链。
 *
 * rev.5（连戏审查）顺序 —— 分六段跑，因为**造型定锚必须等整季正文定稿，审查必须看完所有分镜且赶在花钱出图之前**：
 *   段一 项目级：setting → plan
 *   段二 每集：outline → script（phase="script"，只跑文本）
 *   段三 项目级：costume → refimg
 *   段四 每集：dress → shots（phase="shots"，只跑定妆门控与分镜）
 *   段五 项目级：review（连戏审查，看全季剧本+分镜，只报缺口不改正文，失败不阻断后续）
 *   段六 每集：images → videos（phase="media"，只跑出图/生视频）
 *
 * 设计约束：
 * - 每一步都复用页面里已有的同一个 API 与同一套拆镜规则，不另造第二套实现；
 * - 文本阶段失败即中止该集后续步骤（后一步依赖前一步产物）；
 * - 出图/生视频失败只记数不中断，避免单镜头把整批拖死；
 * - **`refimg` 失败只记数不阻断**（没配图像通道的机器也要能跑大纲），
 *   但 **`dress` 门控失败必须停在 `shots` 之前**（这是有意的例外：定妆没确认就出图等于白烧钱）；
 * - **`costume` 没有定稿剧本只记一条失败、不中断**（后面每集的分镜/出图还能跑）；
 * - 剧本已定稿（episode.status = "locked"）的集：大纲/正文一律跳过，绝不覆盖（见 lib/episodeLock.ts）；
 * - 续跑语义：已有产物默认跳过（不覆盖），只有显式列进 `redo` 的步骤才重算；
 * - shouldStop 在每个镜头、每一集之间检查，保证「中止」真的能停下来。
 */

export type {
  StepKey,
  GatePending,
  GateInfo,
  StepResult,
  ShotRebuildConfirm,
  PipelineOpts,
} from "./pipeline/shared";
export { PIPELINE_STEPS } from "./pipeline/shared";
export { runSetting, runCostume, persistPlanRows, runPlan } from "./pipeline/setting";
export type { EpisodePhase } from "./pipeline/episodeStage";
export { runEpisode } from "./pipeline/episode";
export { runRefimg, runAssets, runDressGate } from "./pipeline/refimg";
export { buildReviewInputs, runReview } from "./pipeline/review";
export { runProject, summarize } from "./pipeline/project";
