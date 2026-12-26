/**
 * 剧本正文清洗：模型有时会把「思考草稿」和正文一起输出，
 * 并把同一段场景反复重写（实测第11集把场景一/二/三循环重写了17次）。
 * 这里做保守清洗，只在证据充分时删除，正常剧本原样返回。
 *
 * 规则：
 * 1. 第一个合法「场景X …」标记之前的内容一律丢弃（那是思考草稿）。
 * 2. 块之间以思考短语开头的行丢弃（如「好吧，我需要认真扩充」）。
 * 3. 同一规范化场景标题、且首行前20字相同的块视为重复重写，
 *    只保留第一次出现的那一份。
 */

/** 合法的正文场景标记行，如「场景一 巷子 · 夜 · 外」 */
const SCENE_RE = /^\s*场景[一二三四五六七八九十百\d]+\s+\S/;

/** 思考插入的常见开头（只匹配行首，正文行不以这些词开头） */
const THINKING_RE =
  /^\s*(?:用户要求|需要写|让我|注意[：:]|核心剧情|场景设计[（(]|构思|好吧|我需要|嗯[，,]|等等|重新写|扩充|我先|接下来|写完|检查|这样写|整理|以下|于是我|或许|或者写成|可以写)/;

/** 去掉场景标题里的括号注释与多余空白，得到可比较的规范化标题 */
function normalizeSceneTitle(line: string): string {
  return line
    .trim()
    .replace(/[（(][^）)]*[）)]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** 取一个块内第一个非空行的前20字，用于判断是否为重写稿 */
function firstLineKey(body: string[]): string {
  const first = body.find((l) => l.trim().length > 0) ?? "";
  return first.trim().slice(0, 20);
}

interface SceneBlock {
  title: string;
  lines: string[];
}

export interface ScriptCleanResult {
  text: string;
  /** 丢弃的开场思考草稿行数 */
  removedIntro: number;
  /** 丢弃的块间思考插入行数 */
  removedThinking: number;
  /** 删除的重复场景块数 */
  removedDupes: number;
}

/**
 * 清洗正文。正常剧本（场景编号递增、无思考插入）原样返回。
 * 返回的 text 已用 \n 归一换行，并去掉首尾空行。
 */
export function cleanScriptText(input: string): ScriptCleanResult {
  const raw = String(input ?? "");
  if (!raw.trim()) return { text: raw, removedIntro: 0, removedThinking: 0, removedDupes: 0 };

  const lines = raw.replace(/\r\n?/g, "\n").split("\n");

  // 1. 找第一个合法场景标记；它之前的全是草稿
  const start = lines.findIndex((l) => SCENE_RE.test(l));
  if (start < 0) {
    // 没有场景标记：可能是不分包体的正文，只清掉明显的思考行
    const kept = lines.filter((l) => !THINKING_RE.test(l));
    const removedThinking = lines.length - kept.length;
    return {
      text: kept.join("\n").replace(/^\n+|\n+$/g, ""),
      removedIntro: 0,
      removedThinking,
      removedDupes: 0,
    };
  }
  const removedIntro = start;

  // 2. 按场景标记切块
  const blocks: SceneBlock[] = [];
  let current: SceneBlock | null = null;
  let removedThinking = 0;
  for (let i = start; i < lines.length; i++) {
    const line = lines[i];
    if (SCENE_RE.test(line)) {
      if (current) blocks.push(current);
      current = { title: normalizeSceneTitle(line), lines: [line] };
      continue;
    }
    if (!current) continue; // start 之前已处理
    if (THINKING_RE.test(line)) {
      removedThinking++;
      continue;
    }
    current.lines.push(line);
  }
  if (current) blocks.push(current);

  // 3. 去重：同一标题 + 首行前20字相同 → 只保留第一次
  const seen = new Map<string, string>(); // `${title}\u0000${firstKey}` -> true
  const kept: string[] = [];
  let removedDupes = 0;
  for (const b of blocks) {
    const body = b.lines.slice(1);
    // 空壳场景块：模型常把「场景设计」大纲清单（连续的场景标题、无正文）也当正文输出
    if (!body.some((l) => l.trim().length > 0)) {
      removedDupes++;
      continue;
    }
    const key = `${b.title}\u0000${firstLineKey(body)}`;
    if (seen.has(key)) {
      removedDupes++;
      continue;
    }
    seen.set(key, "");
    kept.push(...b.lines);
  }

  return {
    text: kept.join("\n").replace(/^\n+|\n+$/g, ""),
    removedIntro,
    removedThinking,
    removedDupes,
  };
}
