/**
 * 分镜与分集规划的纯函数层。
 *
 * 从 StoryboardView 抽出来，目的是让「一键批量流水线」（lib/pipeline.ts）能复用同一套拆镜规则，
 * 而不是让页面和流程各写一份、结果不一致。
 */
import type { Shot, ShotDraft } from "./api";
import { applyGlossary } from "./glossary";

export const SIZES = ["大远景", "远景", "全景", "中景", "近景", "特写", "大特写"];
export const CAMERAS = ["固定", "推", "拉", "摇", "移", "跟", "升降"];
/** 机位/视角：与运镜（CAMERAS）是两回事，前者决定「从哪儿拍」，后者决定「镜头怎么动」。 */
export const CAMERA_POSITIONS = [
  "平视正面",
  "平视侧面",
  "过肩",
  "主观视角",
  "背面",
  "俯拍",
  "仰拍",
  "低角度",
  "高角度",
];
export const CAMERA_POSITION_DEFAULT = "平视正面";

export const blankShot = (episodeId: string, index: number): Partial<Shot> => ({
  episode_id: episodeId,
  index_no: index,
  shot_size: "中景",
  camera: "固定",
  camera_position: CAMERA_POSITION_DEFAULT,
  duration_sec: 5,
  description: "",
  dialogue: "",
  action: "",
  emotion: "",
  lighting: "",
  scene_note: "",
  cast_state: "",
  prompt: "",
  video_prompt: "",
  prompt_auto: 1,
  video_prompt_auto: 1,
  status: "draft",
});

/* ---------------------------------------------------------------- 分集规划 */

// 解析与校验的实现搬到 lib/plan.ts（多形态容错 + 建集校验），
// 这里转发，保持既有 import 路径不变。
export {
  parsePlan,
  parsePlanDetailed,
  validatePlanRows,
  describePlanFormat,
  isPlaceholderTitle,
  PLAN_FORMAT_LABEL,
} from "./plan";
export type { PlanRow, PlanFormat, PlanParseResult, PlanIssue, PlanIssueKind, PlanSkippedLine } from "./plan";

/* ---------------------------------------------------------------- 拆镜 */

export interface PreviewShot {
  index_no: number;
  scene: string;
  description: string;
  dialogue: string;
  duration_sec: number;
  shot_size: string;
  camera: string;
  /** 机位/视角（平视正面/过肩/俯拍…），与运镜 camera 分开存 */
  camera_position: string;
  /** 连续动作：「起手姿态 → 终态」，≤40 字 */
  action: string;
  /** 情绪：「起始 → 结束」，≤20 字 */
  emotion: string;
  /** 光位与光线质感，≤30 字 */
  lighting: string;
  /** 本镜补充陈设，≤40 字 */
  scene_note: string;
  /** 造型状态 JSON 字符串：[{"id":"ch_x","state":"..."}] */
  cast_state: string;
  /** 模型判定的本镜道具名（只能来自道具名单） */
  props?: string[];
  /** 出图提示词 */
  prompt: string;
  /** 生视频提示词（写运镜与动作起止）；本地规则拆镜时为空，由后端回落 prompt */
  video_prompt: string;
  /** 1=系统产出（模型直出/组装器），可被重装；0=人工改过，重建不得覆盖 */
  prompt_auto: number;
  video_prompt_auto: number;
}

/** 新字段的软上限：模型爱写长，超了按字截断，别让它撑破提示词预算。 */
const TEXT_LIMITS = { action: 40, emotion: 20, lighting: 30, scene_note: 40 } as const;

function clampText(value: unknown, max: number): string {
  const t = String(value ?? "").replace(/\s+/g, " ").trim();
  return t.length > max ? t.slice(0, max) : t;
}

/** 造型状态归一化：只认 `[{id,state}]` 数组，其它形态一律转成空串（宁缺勿脏）。 */
function normalizeCastState(value: unknown): string {
  if (Array.isArray(value)) {
    const rows = value
      .map((v) => {
        const id = String((v as Record<string, unknown>)?.id ?? "").trim();
        const state = clampText((v as Record<string, unknown>)?.state, 40);
        return id && state ? { id, state } : null;
      })
      .filter((x): x is { id: string; state: string } => !!x);
    return rows.length ? JSON.stringify(rows) : "";
  }
  const s = String(value ?? "").trim();
  if (!s) return "";
  try {
    const parsed = JSON.parse(s);
    return normalizeCastState(parsed);
  } catch {
    return "";
  }
}

const DIALOGUE_RE = /^([^\s：:，。、；]{1,8})[：:]\s*(.+)$/;
const SCENE_RE = /^(场景|第[一二三四五六七八九十\d]+场|内景|外景|INT|EXT|【)/;
const NAME_BLOCK = /[的了着起出响亮来去到显传叫喊说看听走站坐]|屏|光|声|画面|镜头/;

const ACTION_CAMERA = ["冲", "跑", "追", "扑", "砸", "飞", "撞", "逃"];

function estimateDuration(dialogue: string, hasAction: boolean): number {
  const chars = dialogue.replace(/\s/g, "").length;
  const bySpeech = chars > 0 ? chars / 4.2 : 0;
  const raw = Math.max(bySpeech, hasAction ? 2.6 : 1.8);
  return Math.max(1.5, Math.min(8, Math.round(raw * 2) / 2));
}

function matchDialogue(line: string, known: Set<string>): { role: string; text: string } | null {
  const m = line.match(DIALOGUE_RE);
  if (!m) return null;
  const role = m[1].trim();
  if (known.has(role)) return { role, text: m[2].trim() };
  if (role.length > 6 || NAME_BLOCK.test(role)) return null;
  return { role, text: m[2].trim() };
}

/** 按剧本正文拆镜头：场景标题行切场景，「角色：台词」识别台词，其余行作画面动作。 */
export function splitScriptToShots(
  text: string,
  stylePrompt: string,
  known: Set<string>,
  glossaryRaw?: string | null,
): PreviewShot[] {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  const out: PreviewShot[] = [];
  let scene = "场景一";
  let pendingAction: string[] = [];
  let pendingDialogue: string[] = [];

  const flush = () => {
    if (pendingAction.length === 0 && pendingDialogue.length === 0) return;
    const description = pendingAction.join("；");
    const dialogue = pendingDialogue.join(" —— ");
    const n = out.length + 1;
    const size = dialogue && !description ? "近景" : n === 1 ? "全景" : "中景";
    const camera = ACTION_CAMERA.some((k) => description.includes(k)) ? "跟" : "固定";
    out.push({
      index_no: n,
      scene,
      description: description || `【${scene}】`,
      dialogue,
      duration_sec: estimateDuration(dialogue, pendingAction.length > 0),
      shot_size: size,
      camera,
      // 本地规则拆镜没有导演意识：机位给中性的平视正面，其余新字段留空由人补。
      camera_position: CAMERA_POSITION_DEFAULT,
      action: clampText(description, TEXT_LIMITS.action),
      emotion: "",
      lighting: "",
      scene_note: "",
      cast_state: "",
      prompt: applyGlossary([stylePrompt, description].filter(Boolean).join("，"), glossaryRaw),
      video_prompt: "",
      // 本地规则产出的提示词属于系统产出，可被重拆覆盖
      prompt_auto: 1,
      video_prompt_auto: 1,
    });
    pendingAction = [];
    pendingDialogue = [];
  };

  for (const line of lines) {
    if (SCENE_RE.test(line) && line.length <= 30) {
      flush();
      scene = line.replace(/^【|】$/g, "");
      continue;
    }
    const dlg = matchDialogue(line, known);
    if (dlg) {
      pendingDialogue.push(`${dlg.role}：${dlg.text}`);
      if (pendingDialogue.length >= 2) flush();
    } else {
      if (pendingDialogue.length > 0) flush();
      pendingAction.push(line);
      if (pendingAction.join("").length >= 60) flush();
    }
  }
  flush();
  return out;
}

/* ------------------------------------------------- 模型拆镜结果归一化 */

const clampSec = (n: number) => Math.max(1.5, Math.min(8, Math.round(n * 2) / 2));

/**
 * 把 shot 阶段模型返回的 ShotDraft[] 归一化成可直接写库的 PreviewShot[]。
 *
 * 模型输出不可全信：景别/运镜可能是自由描述或英文，时长可能越界，提示词可能没带画风前缀。
 * 这里做一层白名单校正与兜底，保证写进 shot 表的数据永远是合法枚举、合规时长、非空提示词。
 */
export function llmShotsToRows(
  drafts: ShotDraft[],
  stylePrompt: string,
  glossaryRaw?: string | null,
): PreviewShot[] {
  const style = String(stylePrompt ?? "").trim();
  const withStyle = (text: string) => {
    const t = text.trim();
    if (!t) return "";
    if (!style || t.includes(style)) return t;
    return `${style}，${t}`;
  };
  // 先拼画风前缀，再应用项目词典（与后端对 out["prompt"] 的处理顺序一致：style 在前，词典在后）
  const withGlossary = (text: string) => applyGlossary(withStyle(text), glossaryRaw);

  const pick = (value: unknown, allowed: string[], fallback: string) => {
    const v = String(value ?? "").trim();
    if (!v) return fallback;
    const hit = allowed.find((a) => v === a) ?? allowed.find((a) => v.includes(a) || a.includes(v));
    return hit ?? fallback;
  };

  return drafts
    .map((d) => {
      const description = String(d.description ?? "").trim();
      const dialogue = String(d.dialogue ?? "").trim();
      const imagePrompt = String(d.image_prompt ?? "").trim();
      const videoPrompt = String(d.video_prompt ?? "").trim();
      const rawSec = Number(d.duration_sec ?? 5);
      return {
        scene: String(d.scene ?? "").trim() || "场景一",
        description,
        dialogue,
        duration_sec: clampSec(Number.isFinite(rawSec) ? rawSec : 5),
        shot_size: pick(d.shot_size, SIZES, "中景"),
        camera: pick(d.camera, CAMERAS, "固定"),
        // 机位必须落在白名单里，落了空值 UI 下拉框会显示空白 → 统一兜到平视正面
        camera_position: pick(d.camera_position, CAMERA_POSITIONS, CAMERA_POSITION_DEFAULT),
        // 2026-12-28 用户拍板：分镜时就按剧本大纲把字段写全，平铺卡不留空白。
        // 模型偶尔漏写的字段按「已有素材」推基础值：动作回落画面描述、情绪/光位给中性兜底，
        // 保证卡片上每一项都有内容可看，人工要改再改。
        action: clampText(d.action ?? description, TEXT_LIMITS.action) || clampText(description, TEXT_LIMITS.action),
        emotion: clampText(d.emotion, TEXT_LIMITS.emotion) || "平静 → 平静",
        lighting:
          clampText(d.lighting, TEXT_LIMITS.lighting) || "自然光，明暗适中，色温中性",
        scene_note: clampText(d.scene_note, TEXT_LIMITS.scene_note),
        cast_state: normalizeCastState(d.cast_state),
      props: Array.isArray(d.props) ? (d.props as unknown[]).map((x) => String(x ?? "").trim()).filter(Boolean) : [],
        // 提示词兜底链：模型给的 image_prompt > 画面描述 > 台词
        prompt: withGlossary(imagePrompt || description || dialogue),
        video_prompt: withGlossary(videoPrompt),
        // 模型直出的提示词算系统产出（可被下次重拆覆盖）；用户手改后才会被标成 0
        prompt_auto: 1,
        video_prompt_auto: 1,
      } as PreviewShot;
    })
    .filter((r) => r.prompt.trim().length > 0)
    .map((r, i) => ({ ...r, index_no: i + 1 }));
}
