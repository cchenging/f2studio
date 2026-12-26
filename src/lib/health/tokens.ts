/**
 * 体检词表（全站唯一 · D-04 / G-14 · §7.1）。
 *
 * 规矩：**用户可见的素材状态只用这 6 个词**，每个词配一句解释（为什么不能用）与一个修复动作。
 * 任何界面都不得再自造「草稿图 / 草案静帧 / 缺参考图 / 提示词过期 / 缺配音 / 参考待绑定」这类同义黑话；
 * 需要描述成因时写在 `detail` 或 `explain` 里（一句话，不重复状态词），状态词只从本文件取。
 *
 * `explain` 是「不可用原因」解释面板的唯一文案：点任何位置的词都展开同一句话，不许别处另写。
 *
 * 本文件零依赖、零 React，供前端全部界面与单测共用；
 * Rust 侧同口径见 src-tauri/src/health.rs（同一张表，两边由测试锁住词形）。
 */

/** 素材状态码：库里/接口里的判定值，永远不要直接显示给用户 */
export type HealthCode = "unbound" | "no_ref" | "draft_image" | "stale_image" | "no_video" | "no_voice";

export interface HealthWord {
  code: HealthCode;
  /** 用户看到的唯一状态词 */
  word: string;
  /** 用户能做的修复动作（按钮文案） */
  fix: string;
  /** 修复入口：工作区 key，交给 App.tsx 的 f2-goto 归一 */
  goto: "script" | "storyboard" | "assets" | "shoot" | "casting";
  /** 为什么不能用、不管它会怎样：解释面板唯一文案（句式统一，不复述状态词） */
  explain: string;
}

/** 顺序即展示顺序（越靠前越该先修：没绑定 > 没参考 > 草案 > 过期 > 没视频 > 没音色） */
export const HEALTH_WORDS: readonly HealthWord[] = [
  {
    code: "unbound",
    word: "缺角色绑定",
    fix: "去绑定",
    goto: "storyboard",
    explain: "这些镜头没有绑定任何角色，跨镜一致性无从判定，出图时只能按空镜处理",
  },
  {
    code: "no_ref",
    word: "缺参考图",
    fix: "去选参考",
    goto: "casting",
    explain: "角色还没采用参考图，现在出图没有外观依据，只能按文字描述画（依据已采用的参考图，不看候选图）",
  },
  {
    code: "draft_image",
    word: "图为草案",
    fix: "去补参考",
    goto: "casting",
    explain: "出图时没有参考图依据，这张静帧只能当预览，不进最终合成",
  },
  {
    code: "stale_image",
    word: "图已过期",
    fix: "重新出图",
    goto: "storyboard",
    explain: "剧本正文改过，这张静帧还是按旧正文出的，画面可能和现在的台词对不上",
  },
  {
    code: "no_video",
    word: "缺视频",
    fix: "去生视频",
    goto: "storyboard",
    explain: "这一镜还没有视频，合成时只能用静帧按时长补画面",
  },
  {
    code: "no_voice",
    word: "缺音色",
    fix: "去配音色",
    goto: "storyboard",
    explain: "这一镜有台词但还没配音，合成时这一段会没有声音",
  },
];

/** 词形清单（门禁扫描用：用户可见文案里只能出现这些状态词） */
export const HEALTH_WORD_LIST: readonly string[] = HEALTH_WORDS.map((w) => w.word);

export const HEALTH_CODE_LIST: readonly HealthCode[] = HEALTH_WORDS.map((w) => w.code);

export function isHealthCode(v: unknown): v is HealthCode {
  return typeof v === "string" && HEALTH_WORDS.some((w) => w.code === v);
}

export function healthWord(code: HealthCode): HealthWord {
  const hit = HEALTH_WORDS.find((w) => w.code === code);
  if (!hit) throw new Error(`未知的状态码: ${code}`);
  return hit;
}

export function healthWordText(code: HealthCode): string {
  return healthWord(code).word;
}

/** 统一解释句（解释面板里的那一句） */
export function healthWordExplain(code: HealthCode): string {
  return healthWord(code).explain;
}

/** 统一修复动作文案（任何位置的修复按钮都用这一句） */
export function healthFixLabel(code: HealthCode): string {
  return healthWord(code).fix;
}

/** 统一修复入口（工作区 key） */
export function healthGoto(code: HealthCode): HealthWord["goto"] {
  return healthWord(code).goto;
}

/**
 * 体检「节点结论」文案：这是流程体检的结论（正文/提示词/定妆/合成四个节点），
 * 不是素材状态词，所以不进 6 词表；但同样必须全站唯一，不许各写各的。
 */
export type HealthNodeState = "fresh" | "stale" | "unknown";

export const HEALTH_NODE_TEXT: Record<HealthNodeState, string> = {
  fresh: "正常",
  stale: "已过期",
  unknown: "未知 · 需确认",
};

export function healthNodeText(st: HealthNodeState | string | null | undefined): string {
  if (st === "fresh") return HEALTH_NODE_TEXT.fresh;
  if (st === "stale") return HEALTH_NODE_TEXT.stale;
  return HEALTH_NODE_TEXT.unknown;
}

/**
 * 「图为草案」的唯一解释句（D-04）：草案为什么能出、出完会怎样。
 * 任何界面要讲这件事，只准引用本常量，不许各写各的。
 */
export const DRAFT_NOTICE =
  "现在出图不会拦死：结果标「图为草案」、卡片带黄色「图为草案」徽章，且不进合成";

/**
 * 草案转正式的唯一下一步：状态词用「图为草案」，修复动作取动作词表 lib/actions.ts 的
 * genImage.regen（「重新出图」）。两处词形由单测锁住，改了动作表这里必须跟着改。
 */
export const DRAFT_FIX_TAIL = "补齐参考图后点「重新出图」即成正式";

/** 「图为草案」的完整口径：一句解释 + 一句下一步，中间用「；」连，保持原有排版。 */
export function draftSentence(): string {
  return `${DRAFT_NOTICE}；${DRAFT_FIX_TAIL}。`;
}

/** 进入「拆镜头」前的一句话门禁说明（同一句话只在这一处拼） */
export function healthGateSentence(summaryText: string): string {
  return summaryText
    ? `本集还有 ${summaryText}：拆镜头会照常跑，但这些问题会一路带到出图与合成`
    : "本集逐项都对上了：可以直接拆镜头";
}
