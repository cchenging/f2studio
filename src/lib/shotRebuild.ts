/**
 * 拆镜重建的「保留策略」纯函数层。
 *
 * 目标：重建镜头时默认不丢已有产物。
 * - 旧镜头一律软删（写 deleted_at），不物理删，磁盘文件不会变孤儿；
 * - 按集号把 image_path / video_path / audio_path / audio_duration / duration_sec 迁到新镜头；
 * - 对不上的旧产物进「未挂载产物」列表，只展示不删除；
 * - discard=true 才是真丢弃（产物路径不迁移，文件仍留在磁盘）。
 *
 * 抽成纯函数是为了能单测：这条逻辑一旦写错，用户就是拿真金白银重出图。
 */
import type { Shot } from "./api";
import type { PreviewShot } from "./shots";

export interface KeptAsset {
  index_no: number;
  kind: "图" | "视频" | "配音";
  path: string;
}

export interface RebuildPlan {
  /** 旧镜头 → 软删记录 */
  softDelete: { id: string; deleted_at: string }[];
  /** 新镜头 → 待写入行（含迁移来的产物与正文指纹） */
  inserts: Partial<Shot>[];
  /** 迁移成功的产物（用于提示「已保留 N 个」） */
  kept: KeptAsset[];
  /** 未能对齐的旧产物（只展示，不删除） */
  unmounted: KeptAsset[];
  /** 参与重建的旧镜头里，有产物的数量（用于确认弹窗文案） */
  withAssets: number;
  /** 会被软删的旧镜头行数 */
  softDeleteCount: number;
}

function assetsOf(s: Shot): KeptAsset[] {
  const out: KeptAsset[] = [];
  const idx = Number(s.index_no);
  if (String(s.image_path ?? "").trim()) out.push({ index_no: idx, kind: "图", path: String(s.image_path) });
  if (String(s.video_path ?? "").trim()) out.push({ index_no: idx, kind: "视频", path: String(s.video_path) });
  if (String(s.audio_path ?? "").trim()) out.push({ index_no: idx, kind: "配音", path: String(s.audio_path) });
  return out;
}

/** 当前集里「已有产物」的镜头数：确认弹窗要用它说清「其中 M 个已有出图/配音」。 */
export function countShotsWithAssets(shots: Shot[]): number {
  return shots.filter((s) => assetsOf(s).length > 0).length;
}

export function planShotRebuild(
  episodeId: string,
  old: Shot[],
  next: PreviewShot[],
  scriptHash: string,
  discard: boolean,
  nowIso: string,
): RebuildPlan {
  const oldByIndex = new Map<number, Shot>();
  for (const s of old) oldByIndex.set(Number(s.index_no), s);

  const softDelete = old.map((s) => ({ id: String(s.id), deleted_at: nowIso }));
  const nextIdx = new Set(next.map((p) => p.index_no));
  const inserts: Partial<Shot>[] = [];
  const kept: KeptAsset[] = [];
  const unmounted: KeptAsset[] = [];

  for (const r of next) {
    const prev = discard ? undefined : oldByIndex.get(r.index_no);
    // D2 修复：carry 必须带上「这张图是不是草案」与「来自哪个任务」。
    // 少了 image_draft，重建后草案图会被当成正式图，compose_skips_draft 判不出来直接混进成片。
    const hasImage = !!String(prev?.image_path ?? "").trim();
    const carry: Partial<Shot> | null = prev
      ? {
          image_path: prev.image_path ?? undefined,
          video_path: prev.video_path ?? undefined,
          audio_path: prev.audio_path ?? undefined,
          audio_duration: prev.audio_duration ?? undefined,
          duration_sec: prev.duration_sec ?? r.duration_sec,
          image_draft: prev.image_draft ?? undefined,
          adopted_from_task_id: prev.adopted_from_task_id ?? undefined,
        }
      : null;
    if (prev) kept.push(...assetsOf(prev));

    // D3 修复：prompt_auto=0 表示用户手改过这段提示词，重建不得用模型输出覆盖它。
    // 只保护被改过的那一段（出图 / 生视频各自独立），另一段照常换成新拆镜结果。
    const keepPrompt = !discard && !!prev && Number(prev.prompt_auto ?? 1) === 0;
    const keepVideo = !discard && !!prev && Number(prev.video_prompt_auto ?? 1) === 0;
    // 手改过但原文是空串（历史脏数据）时不算「保护成功」，否则会把提示词清空
    const prevPrompt = String(prev?.prompt ?? "").trim();
    const prevVideo = String(prev?.video_prompt ?? "").trim();
    const useOldPrompt = keepPrompt && !!prevPrompt;
    const useOldVideo = keepVideo && !!prevVideo;

    inserts.push({
      episode_id: episodeId,
      index_no: r.index_no,
      description: r.description,
      dialogue: r.dialogue,
      shot_size: r.shot_size,
      camera: r.camera,
      camera_position: r.camera_position,
      action: r.action,
      emotion: r.emotion,
      lighting: r.lighting,
      scene_note: r.scene_note,
      cast_state: r.cast_state,
      prompt: useOldPrompt ? String(prev?.prompt) : r.prompt,
      video_prompt: useOldVideo ? String(prev?.video_prompt) : r.video_prompt,
      // 手改保护的镜头，来源标记跟着搬过去，否则下一轮重建又会把它当自动产出覆盖掉
      prompt_auto: useOldPrompt ? 0 : r.prompt_auto ?? 1,
      video_prompt_auto: useOldVideo ? 0 : r.video_prompt_auto ?? 1,
      // 组装快照只对「还是旧提示词」的镜头有意义：提示词被换成新的，旧快照就是谎报
      prompt_meta: useOldPrompt ? prev?.prompt_meta ?? undefined : undefined,
      // 有图搬过来的镜头，status 要跟真实产物一致；没图才是 draft
      status: hasImage ? String(prev?.status ?? "imaged") : "draft",
      source_script_hash: scriptHash,
      ...(carry ?? { duration_sec: r.duration_sec }),
    });
  }

  if (!discard) {
    for (const s of old) {
      if (nextIdx.has(Number(s.index_no))) continue;
      unmounted.push(...assetsOf(s));
    }
  }

  return {
    softDelete,
    inserts,
    kept,
    unmounted,
    withAssets: countShotsWithAssets(old),
    softDeleteCount: softDelete.length,
  };
}

/* ------------------------------------------------------------ T0-3 差异确认 */

/** 一条镜号差异：新增 / 删除 / 字段变更。 */
export interface ShotDiff {
  index_no: number;
  kind: "新增" | "删除" | "变更";
  /** 字段级变更明细（「变更」时至少一条；新增/删除时为空） */
  changes: FieldDiff[];
  /** 这一镜原来有没有产物（决定丢失风险） */
  hasAssets: boolean;
}

/** 字段级变更（保留数值类型，方便统计与断言） */
export interface FieldDiff {
  field: string;
  label: string;
  oldValue: string;
  newValue: string;
}

/** 整集重建差异清单（纯函数，dry-run 的核心：不写任何库） */
export interface RebuildDiff {
  /** 新增镜号 */
  added: number[];
  /** 删除镜号（新方案里不再出现的旧镜） */
  removed: number[];
  /** 同镜号但字段有变更 */
  changed: ShotDiff[];
  /** 产物处理预览（按镜号迁移 / 未挂载） */
  keptAssets: KeptAsset[];
  unmountedAssets: KeptAsset[];
  /** 总变更条数 = 新增 + 删除 + 变更镜数 */
  total: number;
  /** 完全无差异（旧镜与新方案逐字段一致，且数量相同） */
  identical: boolean;
}

/** 差异对比覆盖的字段（与 planShotRebuild 写入的字段一一对应）。 */
const DIFF_FIELDS: { field: keyof Shot; label: string }[] = [
  { field: "description", label: "画面" },
  { field: "dialogue", label: "台词" },
  { field: "shot_size", label: "景别" },
  { field: "camera", label: "运镜" },
  { field: "camera_position", label: "机位" },
  { field: "action", label: "动作" },
  { field: "emotion", label: "情绪" },
  { field: "lighting", label: "光线" },
  { field: "scene_note", label: "陈设" },
  { field: "cast_state", label: "造型状态" },
  { field: "prompt", label: "出图提示词" },
  { field: "video_prompt", label: "视频提示词" },
  { field: "duration_sec", label: "时长" },
];

function norm(v: unknown): string {
  return String(v ?? "").replace(/\r\n/g, "\n").trim();
}

/**
 * dry-run：算「即将发生的差异」，不写库、不删行、不动 updated_at。
 *
 * 规则：
 * - 手改过的提示词（prompt_auto=0 且原文非空）在重建时会被 planShotRebuild 保护，
 *   这里也按「保护后的值」对比，避免把不会发生的覆盖报给用户；
 * - 有产物的镜头按镜号对齐，差异清单单独列出迁移/未挂载，方便用户判断风险；
 * - 新增 / 删除按镜号集合差计算。
 */
export function diffShotRebuild(
  old: Shot[],
  next: PreviewShot[],
  discard: boolean,
): RebuildDiff {
  const oldByIndex = new Map<number, Shot>();
  for (const s of old) oldByIndex.set(Number(s.index_no), s);
  const nextByIndex = new Map<number, PreviewShot>();
  for (const p of next) nextByIndex.set(Number(p.index_no), p);

  const added: number[] = [];
  const removed: number[] = [];
  const changed: ShotDiff[] = [];

  for (const p of next) {
    const prev = oldByIndex.get(p.index_no);
    if (!prev) {
      added.push(p.index_no);
      continue;
    }
    const changes: FieldDiff[] = [];
    for (const { field, label } of DIFF_FIELDS) {
      let oldV = norm(prev[field]);
      let newV = norm(p[field as keyof PreviewShot]);
      // 手改保护：重建不会覆盖这两段，差异里也不该报。
      if (!discard && field === "prompt" && Number(prev.prompt_auto ?? 1) === 0 && oldV) newV = oldV;
      if (!discard && field === "video_prompt" && Number(prev.video_prompt_auto ?? 1) === 0 && oldV) newV = oldV;
      if (oldV !== newV) changes.push({ field, label, oldValue: oldV, newValue: newV });
    }
    if (changes.length > 0) {
      changed.push({
        index_no: p.index_no,
        kind: "变更",
        changes,
        hasAssets: assetsOf(prev).length > 0,
      });
    }
  }
  for (const s of old) {
    if (!nextByIndex.has(Number(s.index_no))) removed.push(Number(s.index_no));
  }
  added.sort((a, b) => a - b);
  removed.sort((a, b) => a - b);

  // 产物迁移预览：复用 planShotRebuild 的结果，保证「差异表」与「真正写入」完全一致。
  const plan = planShotRebuild("dry-run", old, next, "", discard, "dry-run");
  return {
    added,
    removed,
    changed,
    keptAssets: plan.kept,
    unmountedAssets: plan.unmounted,
    total: added.length + removed.length + changed.length,
    identical: added.length === 0 && removed.length === 0 && changed.length === 0,
  };
}