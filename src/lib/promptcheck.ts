/**
 * 提示词体检：跨阶段共用一套口径。
 *
 * 资产页和分镜页各自写一套检查规则，早晚会漂成两个标准（长度改一处忘另一处，
 * 禁词一边加一边没加）。所以口径集中在这里，页面只负责展示。
 *
 * 阈值比提示词里的要求留了容差：要求写 160-300 字，体检按 150-320 判，
 * 免得因为差三个字就一片飘红，把真正的问题淹掉。
 */

export interface CheckResult {
  len: number;
  issues: string[];
  ok: boolean;
}

/** 字数口径（与 llm.rs 里的硬约束对应，留 10-20 字容差） */
export const LEN_LIMIT = {
  /** 资产视角：要求 160-300 */
  assetView: { min: 150, max: 320, label: "160-300" },
  /** 镜头出图提示词：要求 110-190 */
  shotImage: { min: 100, max: 210, label: "110-190" },
  /** 分镜生视频提示词：要求 100-260（2026-12-27 五段式升级，与 prompt_build.rs 的 VIDEO_MIN/MAX 同步） */
  shotVideo: { min: 90, max: 300, label: "100-260" },
} as const;

/** 跨镜/跨视角指代：每条提示词都必须能独立投喂。 */
const REF_PATTERNS: Array<[RegExp, string]> = [
  [/同上|同前|如前|见上|见其他视角|保持一致|保持不变/, "跨镜指代"],
];

/** 多视图词：一张图只画一个视角，出现即违规。 */
const MULTIVIEW_PATTERNS: Array<[RegExp, string]> = [
  [/三视图|多视角拼|拼版|分屏|画中画|九宫格|四宫格/, "多视图词"],
];

/** 空泛形容词：模型无法成像，等于没写。 */
const VAGUE_PATTERNS: Array<[RegExp, string]> = [
  [/精致|高级感|氛围感|质感拉满/, "空泛形容词"],
];

const LATIN = /[A-Za-z]{2,}/;
const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/u;

/**
 * 提示词比对前的归一化：去掉空白与标点再比。
 * 提示词原句自带句末标点，而模型把它缝进句子时会换成逗号（实测 56 字提示词只有末尾「。」被改成「，」），
 * 逐字含标点会让本来锁住的脸判成「缺提示词」，把真问题淹掉。词序必须连续，所以仍能拦住换脸。
 */
const ANCHOR_STRIP = /[\s，。；：、！？""''（）()《》【】〈〉—…·,.!?;:"'`~\-]/g;

function normAnchor(s: unknown): string {
  return String(s ?? "").replace(ANCHOR_STRIP, "");
}

export interface CheckOptions {
  /** 是否禁多视图词（静帧/设定板要禁，视频提示词里写"不要分屏"反而是对的） */
  multiview: boolean;
  /** 是否禁英文单词与 emoji（中文出图口径） */
  chineseOnly: boolean;
  min: number;
  max: number;
  /** 缺提示词时的提示文案，不给就不查提示词 */
  missingAnchor?: string;
  /** 提示词原句，给了就要求提示词里逐字包含 */
  anchor?: string;
}

function run(prompt: string, o: CheckOptions): CheckResult {
  const p = String(prompt ?? "").trim();
  const issues: string[] = [];
  if (!p) {
    return { len: 0, issues: ["空"], ok: false };
  }
  const anchor = String(o.anchor ?? "").trim();
  if (anchor && !p.includes(anchor)) issues.push(o.missingAnchor ?? "缺提示词");
  if (p.length < o.min) issues.push(`偏短 ${p.length} 字`);
  if (p.length > o.max) issues.push(`偏长 ${p.length} 字`);
  for (const [re, tag] of REF_PATTERNS) if (re.test(p)) issues.push(tag);
  if (o.multiview) for (const [re, tag] of MULTIVIEW_PATTERNS) if (re.test(p)) issues.push(tag);
  for (const [re, tag] of VAGUE_PATTERNS) if (re.test(p)) issues.push(tag);
  if (o.chineseOnly && LATIN.test(p)) issues.push("含英文");
  if (o.chineseOnly && EMOJI.test(p)) issues.push("含表情符号");
  return { len: p.length, issues, ok: issues.length === 0 };
}

/** 资产设定板的单视角提示词 */
export function checkAssetPrompt(prompt: string, anchor: string): CheckResult {
  return run(prompt, {
    multiview: true,
    chineseOnly: true,
    min: LEN_LIMIT.assetView.min,
    max: LEN_LIMIT.assetView.max,
    anchor,
    missingAnchor: "缺提示词开头",
  });
}

export interface AnchorRef {
  name: string;
  anchor: string;
}

/** 镜头出图提示词：出场角色的提示词原句必须逐字在里面，这是唯一的防换脸手段。 */
export function checkShotImage(prompt: string, anchors: AnchorRef[]): CheckResult {
  const p = String(prompt ?? "").trim();
  if (!p) return { len: 0, issues: ["空"], ok: false };
  const base = run(p, {
    multiview: true,
    chineseOnly: true,
    min: LEN_LIMIT.shotImage.min,
    max: LEN_LIMIT.shotImage.max,
  });
  for (const a of anchors) {
    const t = normAnchor(a.anchor);
    if (t && !normAnchor(p).includes(t)) base.issues.push(`缺提示词·${a.name}`);
  }
  return { ...base, ok: base.issues.length === 0 };
}

/** 分镜生视频提示词 */
export function checkShotVideo(prompt: string): CheckResult {
  // 视频提示词里允许出现"不要分屏/不要字幕"这类排除项，所以不查多视图词。
  return run(prompt, {
    multiview: false,
    chineseOnly: true,
    min: LEN_LIMIT.shotVideo.min,
    max: LEN_LIMIT.shotVideo.max,
  });
}

/**
 * 补齐缺失的提示词：插在姓名之后（口径要求"姓名之后紧跟提示词原句"），
 * 找不到姓名就整体前置。只在缺的时候动，已含的一律不碰。
 */
export function prependAnchors(prompt: string, anchors: AnchorRef[]): string {
  let p = String(prompt ?? "").trim();
  for (const a of anchors) {
    const name = String(a.name ?? "").trim();
    const anchor = String(a.anchor ?? "").trim();
    if (!anchor || !name) continue;
    if (normAnchor(p).includes(normAnchor(anchor))) continue;
    const i = p.indexOf(name);
    if (i >= 0) {
      const cut = i + name.length;
      // 提示词基本都以姓名开头，姓名已在句中时要去掉这段前缀，
      // 否则会写出「…二十八岁男性林渡，林渡，二十七八岁男性…」这种重复又自相矛盾的句子。
      const head = `${name}，`;
      const body = anchor.startsWith(head) ? anchor.slice(head.length) : anchor;
      p = `${p.slice(0, cut)}，${body}${p.slice(cut)}`;
    } else {
      p = `${name}，${anchor}，${p}`;
    }
  }
  return p;
}

/** 从画面描述与台词里判断这一镜出场了哪些角色（用于决定该镜要锁几张脸）。 */
export function anchorsInShot(text: string, chars: Array<{ name?: string; sheet_prompt?: string }>): AnchorRef[] {
  const t = String(text ?? "");
  const out: AnchorRef[] = [];
  for (const c of chars) {
    const name = String(c.name ?? "").trim();
    const anchor = String(c.sheet_prompt ?? "").trim();
    if (!name || !anchor) continue;
    if (t.includes(name)) out.push({ name, anchor });
  }
  return out;
}
