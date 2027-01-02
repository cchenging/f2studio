import { invoke, skillOffArg } from "../core";
import { resolveForCurrent } from "../../modelSelector";
import type { AssetGenOpts, AssetImageResult, AssetSheetResult, AssetView, CastingImpact, EpisodeProductionPlan, EpisodeStalenessReport, ID, ImageResult, PoseRefImportResult, PromptBuildEpisodeResult, PromptBuildResult, ShotCastPanel, ShotEditRect, ShotImageEditResult, ShotPoseRefsResult, ShotRefPreview, ShotVideoFrameOptionsResult, ShotVideoRefsResult, VideoFrameImportResult } from "../types";
import type { ConsistencyBoard, ConsistencyCharacter } from "../../consistencyBoard";
import type { ShotTemplateApplyResult, ShotTemplateList } from "../../shotTemplates";
import type {
  ShotRecipeApplyResult,
  ShotRecipeCaptureResult,
  ShotRecipeDeleteResult,
  ShotRecipeList,
} from "../../shotRecipe";
import type { TriCheckResult } from "../../dialogueTriCheck";
import type { ReworkItem, ReworkPack, ReworkSubmitResult } from "../../reworkPack";
import type { ProjectHealth } from "../../projectHealth";
import type { ReviewSheetResult } from "../../reviewSheet";

export const production = {
  /** adopt=true：显式单镜出图/重出 → 覆盖当前画面；不传：批量/流水线 → 仅缺图时自动采用 */
  imageGenerate: (shotId: ID, providerId?: string, prompt?: string, size?: string, adopt?: boolean) => {
    // 2026-12-30：未显式指定时按「当前项目 + 图像类型」的模型选择器选择注入通道与模型覆盖
    const sel = resolveForCurrent("image", providerId);
    return invoke<ImageResult>("image_generate", {
      shot_id: shotId,
      provider_id: sel.providerId ?? null,
      model_override: sel.model ?? null,
      prompt: prompt ?? null,
      size: size ?? null,
      adopt: adopt ?? null,
    });
  },

  /**
   * 这一镜会 / 已经送进模型的参考图清单（与后端 video_generate 取材与选路同源）。
   * 2027-01-01：按当前「项目 + 视频类型」模型选择注入 provider_id / model_override，
   * 保证界面参考条、溯源面板与视频预览事实栏和真实请求用同一通道、同一能力判定。
   */
  shotVideoRefs: (shotId: ID, providerId?: string) => {
    const sel = resolveForCurrent("video", providerId);
    return invoke<ShotVideoRefsResult>("shot_video_refs", {
      shot_id: shotId,
      provider_id: sel.providerId ?? null,
      model_override: sel.model ?? null,
    });
  },

  /**
   * G-19 本地首/尾帧候选清单：本镜当前画面 → 下一镜画面 → 本镜候选图 → 资产参考图 → 已指定帧 → 已导入的本地帧。
   * 与 `video_generate` 取材同源。
   */
  shotVideoFrameOptions: (shotId: ID) =>
    invoke<ShotVideoFrameOptionsResult>("shot_video_frame_options", { shot_id: shotId }),

  /** G-19 本地图片导入首/尾帧素材（自动复制进工程 `assets/frames/`；已在 assets 内返回 imported=false） */
  shotVideoFrameImport: (path: string) => invoke<VideoFrameImportResult>("shot_video_frame_import", { path }),

  /**
   * G-18 局部重绘 / 姿态锁：基于镜头当前画面追加一张新候选（不覆盖当前画面）。
   * - mode="inpaint"：rect 必填（0..1 比例选区），instruction 必填；pose_ref 选填（选区内改用参考图姿态）；
   * - mode="pose"：pose_ref 必填（本工程 assets/ 内的图），instruction 选填；
   * 选区外逐像素保持原图；通道不支持蒙版时后端会自动降级但结果仍只回贴选区。
   */
  shotImageEdit: (
    shotId: ID,
    args: { mode: "inpaint" | "pose"; rect?: ShotEditRect | null; instruction?: string; poseRef?: string | null; providerId?: string; size?: string },
  ) => {
    const sel = resolveForCurrent("image", args.providerId);
    return invoke<ShotImageEditResult>("shot_image_edit", {
      shot_id: shotId,
      mode: args.mode,
      rect: args.rect ?? null,
      instruction: args.instruction ?? null,
      pose_ref: args.poseRef ?? null,
      provider_id: sel.providerId ?? null,
      model_override: sel.model ?? null,
      size: args.size ?? null,
    });
  },

  /**
   * G-18 姿态参考选择器：列某镜头可选的姿态参考图，三组固定顺序：
   * shot（本镜当前画面 + 候选）→ sheet（角色定妆图：本镜角色在前，同项目其它角色在后）→
   * external（已导入 `assets/pose_refs/` 的外部姿态图）。文件不存在/已软删的项已过滤。
   */
  shotPoseRefs: (shotId: ID) =>
    invoke<ShotPoseRefsResult>("shot_pose_refs", { shot_id: shotId }),

  /**
   * G-18 姿态参考选择器：把外部图片导入工程素材 `assets/pose_refs/`（PNG/JPG/WebP，≤30MB）。
   * 已在工程 `assets/` 内的图（如候选/定妆图）原样返回（imported=false）。
   */
  poseRefImport: (path: string) =>
    invoke<PoseRefImportResult>("pose_ref_import", { path }),

  /** 参考图影响面：某角色出场镜头的当前图，到底有没有参考现在这版定妆 */
  castingImpact: (characterId: string) =>
    invoke<CastingImpact>("casting_impact", { character_id: characterId }),

  assetImageGenerate: (table: string, id: ID, prompt?: string, size?: string, opts?: AssetGenOpts) => {
    const sel = resolveForCurrent("image", opts?.providerId);
    return invoke<AssetImageResult>("asset_image_generate", {
      table,
      id,
      prompt: prompt ?? null,
      size: opts?.size ?? size ?? null,
      provider_id: sel.providerId ?? null,
      model_override: opts?.model ?? sel.model ?? null,
      negative_prompt: opts?.negativePrompt ?? null,
      quality: opts?.quality ?? null,
      ratio: opts?.ratio ?? null,
      ref_paths: opts?.refPaths ?? null,
    });
  },

  /** 资产设定板批量出图：views 不传则用库里的 views_json；opts 携带真实模型/参考图/比例/质量/负向 */
  assetSheetGenerate: (table: string, id: ID, views?: AssetView[], size?: string, opts?: AssetGenOpts) => {
    const sel = resolveForCurrent("image", opts?.providerId);
    return invoke<AssetSheetResult>("asset_sheet_generate", {
      table,
      id,
      views: views ?? null,
      size: opts?.size ?? size ?? null,
      provider_id: sel.providerId ?? null,
      model_override: opts?.model ?? sel.model ?? null,
      negative_prompt: opts?.negativePrompt ?? null,
      quality: opts?.quality ?? null,
      ratio: opts?.ratio ?? null,
      ref_paths: opts?.refPaths ?? null,
    });
  },

  /**
   * P7-2 提示词组装器（单镜）：按七段结构拼提示词。
   * - target：image（110–190 字，锁提示词+画风）/ video（60–120 字）；
   * - mode：dry_run 只体检不写库；write 才写回 shot.prompt（或 video_prompt）+ prompt_auto=1
   *   + prompt_meta 快照；
   * - overrides：临时覆盖库字段（不落库），空串表示「这段按空处理」。
   * 手改稿（prompt_auto=0 且已有文本）write 时不会被覆盖，结果里 written=false + skipped 说明。
   */
  shotPromptBuild: (
    shotId: ID,
    target: "image" | "video",
    mode: "dry_run" | "write",
    overrides?: Record<string, unknown>,
    /** 设置里禁用的技能包（逗号分隔 stage）；不给则按角色技能分配自动取 */
    skillOff?: string,
  ) =>
    invoke<PromptBuildResult>("shot_prompt_build", {
      shot_id: shotId,
      target,
      mode,
      overrides: overrides ?? null,
      skill_off: skillOffArg(skillOff),
    }),

  /**
   * P7-2 提示词组装器（本集批量）：逐镜报告，单镜失败不拦其他镜。
   * - only：missing 只补空提示词（默认）/ stale 只重装过期镜头 / all 全量；
   * - 手改稿（prompt_auto=0 且已有文本）一律跳过并计入 stats.skipped_manual。
   */
  shotPromptBuildEpisode: (
    episodeId: ID,
    target: "image" | "video",
    mode: "dry_run" | "write",
    only: "missing" | "stale" | "all" = "missing",
    /** 设置里禁用的技能包（逗号分隔 stage）；不给则按角色技能分配自动取 */
    skillOff?: string,
  ) =>
    invoke<PromptBuildEpisodeResult>("shot_prompt_build_episode", {
      episode_id: episodeId,
      target,
      mode,
      only,
      skill_off: skillOffArg(skillOff),
    }),

  /**
   * P7-3 本镜角色条：一次拿到角色（按 character_ids 原序）+ 参考图状态 + 照片墙 + 场景信息。
   * 返回里的 `project_id` 是「设为参考图」必须带的 projectId，前端不要自己猜。
   */
  shotCastPanel: (shotId: ID) => invoke<ShotCastPanel>("shot_cast_panel", { shot_id: shotId }),

  /**
   * P7-3 参考集预览：与出图同一条 `build_reference_set` 口径，返回这次真正会用的图、
   * 每张的来源（参考图 / 回退第一张 / 旧字段）、被丢弃的原因、场景命中方式，
   * 以及一张拼好的预览图（`sheet.path`，浏览器预览模式下为空串 + `sheet.error` 说明）。
   * 只读，不写库。
   */
  shotReferencePreview: (shotId: ID) =>
    invoke<ShotRefPreview>("shot_reference_preview", { shot_id: shotId }),

  /**
   * P7-5 本集生产向导：每镜七维状态 + 缺口项 + can_compose，外加按步骤聚合的 counts。
   * 只读；执行仍由前端按 steps 顺序调用现有命令（可中断）。
   */
  episodeProductionPlan: (episodeId: ID) =>
    invoke<EpisodeProductionPlan>("episode_production_plan", { episode_id: episodeId }),

  /**
   * T0-2 脏标记过期报告（只读）：本集逐节点 fresh / stale / unknown。
   * **unknown 一律按「未知 · 需确认」展示**（指纹为 NULL 的老数据就是 unknown），
   * 严禁当成「与上游一致」。
   */
  episodeStalenessReport: (episodeId: ID) =>
    invoke<EpisodeStalenessReport>("episode_staleness_report", { episode_id: episodeId }),

  /**
   * NF-02 镜头一致性看板（只读）：某角色全部出图的差异项 + 缩略图。
   * 与 `consistency_board.rs` 同口径，纯本地确定性规则，不调用图像模型。
   */
  consistencyBoard: (characterId: string) =>
    invoke<ConsistencyBoard>("consistency_board", { character_id: characterId }),

  /** NF-02 看板入口：列出项目里参与出镜的角色（带镜头数 / 参考就绪）。 */
  consistencyBoardCharacters: (projectId?: string) =>
    invoke<{ ok: boolean; project_id: string; characters: ConsistencyCharacter[] }>("consistency_board_characters", {
      project_id: projectId ?? "",
    }),

  // ---------------------------------------------------------------------------
  // NF-07 分镜模板库（PRD 7.4）：内置节奏模板，套用后追加镜头骨架（只生成骨架、
  // 不覆盖既有镜头）。
  // ---------------------------------------------------------------------------

  /** 节奏模板清单（内置只读） */
  shotTemplateList: () => invoke<ShotTemplateList>("shot_template_list"),

  /**
   * 套用节奏模板：往指定集追加镜头骨架。
   * count 不传 / 0 = 用模板默认镜数；durationScale 不传 = 1.0（用模板默认秒数）。
   * 新骨架追加在本集现有最大镜号之后，既有镜头一个字段都不改。
   */
  shotTemplateApply: (episodeId: ID, templateId: string, count?: number, durationScale?: number) =>
    invoke<ShotTemplateApplyResult>("shot_template_apply", {
      episode_id: episodeId,
      template_id: templateId,
      count: count ?? 0,
      duration_scale: durationScale ?? null,
    }),

  // ---------------------------------------------------------------------------
  // NF-09 出图生视频参数配方（PRD 7.4）：成功的「通道 + 参数 + 提示词」组合存成配方，
  // 本地 JSON 落盘，可一键套用（套用返回参数，由前端调已有的出图/生视频命令）。
  // ---------------------------------------------------------------------------

  /** 从成功的出图/生视频任务抽取配方；jobId 为空扫描全部成功任务，给 jobId 只抽那一条 */
  shotRecipeCapture: (jobId?: string) =>
    invoke<ShotRecipeCaptureResult>("shot_recipe_capture", { job_id: jobId ?? "" }),

  /** 手工保存一条配方（通道 + 参数 + 提示词） */
  shotRecipeSave: (args: {
    kind: "image" | "video";
    providerId?: string;
    model?: string;
    /** 模型粒度覆盖（非空优先于 model） */
    modelOverride?: string;
    size?: string;
    durationSec?: number;
    prompt: string;
  }) =>
    invoke<{ ok: boolean; key: string; total: number; path: string; recipe: unknown }>("shot_recipe_save", {
      kind: args.kind,
      provider_id: args.providerId ?? "",
      model: args.model ?? "",
      model_override: args.modelOverride ?? null,
      size: args.size ?? "",
      duration_sec: args.durationSec ?? 0,
      prompt: args.prompt,
    }),

  /** 读本地配方清单（只读） */
  shotRecipeList: () => invoke<ShotRecipeList>("shot_recipe_list"),

  /** 一键套用一条配方：返回该配方的参数（前端拿去调已有的出图/生视频命令） */
  shotRecipeApply: (key: string) => invoke<ShotRecipeApplyResult>("shot_recipe_apply", { key }),

  /** 删除一条配方（只删清单条目，不碰 job 表与原始文件） */
  shotRecipeDelete: (key: string) => invoke<ShotRecipeDeleteResult>("shot_recipe_delete", { key }),

  // ---------------------------------------------------------------------------
  // NF-06 台词-字幕-配音三方对齐表（PRD 7.4）：按镜头并列三列，任一列变更即标红未同步。
  // 纯本地比对，只读，不写任何表。
  // ---------------------------------------------------------------------------

  /** 三方对齐表：台词（shot.dialogue）/ 字幕（字幕轴 cue）/ 配音（audio_tracks 留痕） */
  dialogueTriCheck: (episodeId: ID) => invoke<TriCheckResult>("dialogue_tri_check", { episode_id: episodeId }),

  // ---------------------------------------------------------------------------
  // NF-04 一键返工包（PRD 7.4）：从审片反馈（review_feedback）按镜聚合成返工任务包，
  // 一次性提交重出。提交前后端强制校验成本护栏 + ack_guard=true。
  // ---------------------------------------------------------------------------

  // ---------------------------------------------------------------------------
  // NF-03 项目健康分（PRD 7.4）：按五步流程加权给出 0-100 分与失分原因清单，
  // 点原因跳失分处。复用 episode_production_plan / episode_readiness / staleness 口径，
  // 纯本地只读计算，不调外部模型、不新增依赖。
  // ---------------------------------------------------------------------------

  /** 项目健康分（只读）：episodeId 为空时后端取项目下最近更新的一集 */
  projectHealthScore: (projectId?: string, episodeId?: string) =>
    invoke<ProjectHealth>("project_health_score", {
      project_id: projectId ?? "",
      episode_id: episodeId ?? "",
    }),

  /** 读本集返工包（只读）：按镜聚合的返工项 + 成本护栏预估与判定 */
  reworkPackBuild: (episodeId: ID) => invoke<ReworkPack>("rework_pack_build", { episode_id: episodeId }),

  /** G-26 审片清单（只读）：每镜一行（镜号/时间码/内容摘要/台词/反馈位）+ Markdown/HTML 正文 */
  reviewSheetBuild: (episodeId: ID) => invoke<ReviewSheetResult>("review_sheet_build", { episode_id: episodeId }),

  /** G-26 导出审片清单到工程根 exports/：format = "md" | "html"，单文件、重名不覆盖 */
  reviewSheetExport: (episodeId: ID, format: "md" | "html" = "md") =>
    invoke<ReviewSheetResult>("review_sheet_export", { episode_id: episodeId, format }),

  /**
   * 一次性提交返工包：逐镜写入 queued 任务。
   * ack_guard 必须为 true（前端点击确认成本护栏后才传），后端会再跑一次成本护栏判定，
   * 超预算直接阻断、一条任务都不写。
   */
  reworkPackSubmit: (episodeId: ID, items: ReworkItem[], ackGuard: boolean) =>
    invoke<ReworkSubmitResult>("rework_pack_submit", {
      episode_id: episodeId,
      items,
      ack_guard: ackGuard,
    }),
};
