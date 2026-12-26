import { SceneBeat, SceneBlock, Step } from "./types";

export function parseScenes(text: string): SceneBlock[] {
  const blocks = String(text ?? "").split(/\n\s*\n+/).map((b) => b.trim()).filter(Boolean);
  const out: SceneBlock[] = [];
  for (const b of blocks) {
    const lines = b.split("\n").map((l) => l.trim()).filter(Boolean);
    if (lines.length === 0) continue;
    let title = "";
    const first = lines[0];
    if (/^(第[一二三四五六七八九十百\d]+场|场景[一二三四五六七八九十\d]*|【.+】|\d+[.、]\s*|场\s)/.test(first)) {
      title = first;
      lines.shift();
    }
    const beats: SceneBeat[] = lines.map((l) => {
      const m = l.match(/^([^\s：:（）()]{1,14})[：:]\s*(.+)$/);
      if (m) return { kind: "line" as const, who: m[1], text: m[2] };
      return { kind: "action" as const, text: l };
    });
    if (beats.length > 0) out.push({ title, beats });
  }
  return out;
}

/** 快捷改稿三键（PRD 页面 3）：把要求追加进大纲文本一起投喂 —— 后端 script 模板会把 outline 原样拼进 prompt，
 *  所以不需要改 Rust 就能让模型看到改写要求，也不会污染已保存的大纲（只在本次调用里拼） */
export const REVISE: { key: string; label: string; title: string; extra: string }[] = [
  {
    key: "duration",
    label: "控时长",
    title: "保持剧情不变，把正文压到目标时长范围内，删重复动作与冗长形容",
    extra: "【改写要求】保持剧情与人物不变，把正文压缩到 600-800 字；删掉重复的动作描写与冗长形容，台词再短一点，节奏更快。",
  },
  {
    key: "twist",
    label: "加反转",
    title: "在正文中后段插入一次真反转，结尾停在钩子上",
    extra: "【改写要求】保持场景与人物不变，在正文中后段插入一次真正推翻前面判断的反转，最后一句必须停在钩子上。",
  },
  {
    key: "talk",
    label: "口语化",
    title: "台词改成真人日常口语，去掉书面语与解释性台词",
    extra: "【改写要求】保持剧情不变，把所有台词改成真人日常口语，去掉书面语、解释性台词和旁白式说明。",
  },
];

/** 外壳「去建集」跳转契约：跳进来前会把 f2studio.prepStep 写成三步之一；读一次立刻清除。 */
export function readPrepStepRequest(): Step | null {
  try {
    const requested = sessionStorage.getItem("f2studio.prepStep");
    sessionStorage.removeItem("f2studio.prepStep");
    // 旧外链可能还带 topic / setting（两者都已迁出：选题在「AI 起题」卡、设定在角色与场景页）：
    // 一律落到仅剩的分集规划，避免打开空白步骤。
    if (requested === "topic" || requested === "setting" || requested === "plan") return "plan";
  } catch {
    /* sessionStorage 不可用：按无请求处理 */
  }
  return null;
}
