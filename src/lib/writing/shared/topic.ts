import type { Project, TopicOption } from "../../api";

/**
 * 2026-12-16 起本页不再有步骤条：页名由顶栏流程条「项目配置」承担，页内只剩「AI 起题」与「分集规划」两块常驻内容。
 * 原三步（选题 / 设定 / 分集规划）的去向：
 * - 「选题」→ 本页顶部常驻的「AI 起题」卡（选题随时可换，不是一次性步骤）；
 * - 「设定」→ 角色与场景页的「项目设定」（产出是人物/道具/场景，消费方在角色与场景页；本页只留一句指路卡）；
 * - 「分集规划」→ 本页常驻区块（产物是剧集本身）。
 */

export function readOptions(p: Project | null): TopicOption[] {
  const raw = p?.topic_options;
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? (v as TopicOption[]) : [];
  } catch {
    return [];
  }
}

export function optionToText(o: TopicOption): string {
  return [`【剧名】${o.name}`, `【卖点】${o.selling}`, `【核心冲突】${o.conflict}`, `【前三集钩子】${o.hooks}`].join("\n");
}

/** 从候选原文里兜取一个字段：后端只切了 卖点/冲突/钩子，风险是模型偶尔自己多写的一行。 */
export function rawField(raw: string, labels: string[]): string {
  for (const line of String(raw ?? "").split(/\r?\n/)) {
    const t = line.trim();
    for (const lb of labels) {
      if (!t.startsWith(lb)) continue;
      return t.slice(lb.length).replace(/^[:：\s]+/, "").trim();
    }
  }
  return "";
}

/**
 * 候选卡统一的「卖点 / 冲突 / 风险」三行结构。
 *
 * `TopicOption` 实际只有 selling / conflict / hooks，没有 risk 字段：
 * 风险优先从原文里兜取（模型有时会多写一行【风险】），取不到就不占那一行，
 * 再把真实存在的 钩子 补进来 —— 每张卡行数与行序一致，且永远不出现空行。
 */
export function topicRows(o: TopicOption): { label: string; text: string }[] {
  const risk = rawField(o.raw, ["【风险】", "【风险点】", "【雷点】"]);
  const rows = [
    { label: "卖点", text: String(o.selling ?? "").trim() },
    { label: "冲突", text: String(o.conflict ?? "").trim() },
    { label: "风险", text: risk },
    { label: "钩子", text: String(o.hooks ?? "").trim() },
  ].filter((r) => r.text);
  // 三个字段全空（模型只回了自由文本）时至少把原文亮出来，卡片不留白。
  if (rows.length) return rows;
  const raw = String(o.raw ?? "").trim();
  return raw ? [{ label: "原文", text: raw }] : [{ label: "原文", text: "（模型没返回可读内容）" }];
}

/** 不依赖模型的兜底方案：通道不可用时也能拿到三张可选卡片。 */
export function templateOptions(genre: string, brief: string): TopicOption[] {
  const g = genre.trim() || "都市异能爽剧";
  const b = brief.trim() || "主角被生活逼到墙角，突然拿到一个不合常理的能力";
  const seeds = [
    { name: `${g}·第一单`, selling: `${b}，开场 15 秒进冲突`, conflict: "主角只想按时交付，却被两方势力当成关键筹码" },
    { name: `${g}·代价`, selling: `${b}，能力每次使用都要付出可见代价`, conflict: "主角要救一个人，代价是自己少活一天" },
    { name: `${g}·反杀`, selling: `${b}，弱者靠规则漏洞反杀`, conflict: "对手握着主角的致命把柄，主角只能用更狠的规则翻盘" },
  ];
  return seeds.map((s, i) => ({
    index: i + 1,
    name: s.name,
    selling: s.selling,
    conflict: s.conflict,
    hooks: "第1集亮出能力；第2集代价显形；第3集强者登场",
    raw: `【剧名】${s.name}\n【卖点】${s.selling}\n【核心冲突】${s.conflict}\n【前三集钩子】第1集亮出能力；第2集代价显形；第3集强者登场`,
  }));
}
