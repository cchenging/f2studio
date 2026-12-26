/**
 * 项目词典（L3）纯函数模块：零 React / API 依赖。
 *
 * 数据存 project.glossary（TEXT，JSON 字符串），形状冻结为：
 * { style_terms, appearance_terms, rewrite_rules: [{intent, render, note?}], banned_terms }
 * 缺省字段、坏 JSON、半输入态都要能安全解析，不抛错。
 */

/** 单条可拍化改写规则。 */
export interface GlossaryRule {
  intent: string;
  render: string;
  note?: string;
}

/** 项目词典解析后的结构。 */
export interface GlossaryEntry {
  style_terms: string[];
  appearance_terms: string[];
  rewrite_rules: GlossaryRule[];
  banned_terms: string[];
}

/** 空词典。 */
function emptyEntry(): GlossaryEntry {
  return { style_terms: [], appearance_terms: [], rewrite_rules: [], banned_terms: [] };
}

/** 字符串数组清洗：留非空字符串、去首尾空白、去重（保留首次出现顺序）。 */
function cleanStrings(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const s = item.trim();
    if (!s || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
  }
  return out;
}

/** 改写规则清洗：intent / render 必须都是非空字符串；note 可选。 */
function cleanRules(value: unknown): GlossaryRule[] {
  if (!Array.isArray(value)) return [];
  const out: GlossaryRule[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const r = item as Record<string, unknown>;
    const intent = typeof r.intent === "string" ? r.intent.trim() : "";
    const render = typeof r.render === "string" ? r.render.trim() : "";
    if (!intent || !render) continue;
    const note = typeof r.note === "string" ? r.note.trim() : "";
    out.push(note ? { intent, render, note } : { intent, render });
  }
  return out;
}

/**
 * 解析项目词典 JSON：坏 JSON / 非对象 / 缺省字段一律回落到空数组，绝不抛错。
 * 编辑期用户半输入、后端旧数据缺字段都能安全渲染。
 */
export function parseGlossary(raw: string | null | undefined): GlossaryEntry {
  if (typeof raw !== "string" || !raw.trim()) return emptyEntry();
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return emptyEntry();
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return emptyEntry();
  const obj = parsed as Record<string, unknown>;
  return {
    style_terms: cleanStrings(obj.style_terms),
    appearance_terms: cleanStrings(obj.appearance_terms),
    rewrite_rules: cleanRules(obj.rewrite_rules),
    banned_terms: cleanStrings(obj.banned_terms),
  };
}

/**
 * 把词典作用到已组装好的提示词文本上（与后端 prompt_build.rs::apply_glossary 语义等价）。
 *
 * 顺序：先按 rewrite_rules 数组顺序逐条做字面替换（intent → render），再删除所有
 * banned_terms 子串并做中文逗号清理。坏 JSON / 空 raw → 原样返回 text。
 *
 * 用 indexOf 循环替换而非正则，避免 intent / render 含 . * ( ) [ ] 等正则元字符时被误解释；
 * 字面替换语义与 Rust 的 str::replace 完全一致（含全部出现位置）。
 */
export function applyGlossary(text: string, raw: string | null | undefined): string {
  if (typeof raw !== "string" || !raw.trim()) return text;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return text;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return text;
  const obj = parsed as Record<string, unknown>;
  let out = text;

  // 1) rewrite_rules：按数组顺序逐条字面替换（skip 空 intent / intent===render）
  if (Array.isArray(obj.rewrite_rules)) {
    for (const rule of obj.rewrite_rules as unknown[]) {
      if (!rule || typeof rule !== "object" || Array.isArray(rule)) continue;
      const r = rule as Record<string, unknown>;
      const intent = typeof r.intent === "string" ? r.intent : "";
      const render = typeof r.render === "string" ? r.render : "";
      if (!intent || intent === render) continue;
      out = replaceAllLiteral(out, intent, render);
    }
  }

  // 2) banned_terms：删除所有出现的禁用词，有实际改动才做逗号清理
  if (Array.isArray(obj.banned_terms)) {
    let changed = false;
    for (const term of obj.banned_terms as unknown[]) {
      if (typeof term !== "string" || !term) continue;
      if (out.includes(term)) {
        out = replaceAllLiteral(out, term, "");
        changed = true;
      }
    }
    if (changed) out = cleanCommas(out);
  }

  return out;
}

/** 字面全量替换：等价于 Rust str::replace，不走正则，正则元字符按普通字符处理。 */
function replaceAllLiteral(source: string, from: string, to: string): string {
  if (!from) return source;
  let out = "";
  let cursor = 0;
  let idx = source.indexOf(from, cursor);
  while (idx !== -1) {
    out += source.slice(cursor, idx) + to;
    cursor = idx + from.length;
    idx = source.indexOf(from, cursor);
  }
  return out + source.slice(cursor);
}

/** 删除禁用词后的中文逗号清理：折叠连续「，」，去掉行首 / 行尾多余逗号，保留换行。 */
function cleanCommas(s: string): string {
  const chars = Array.from(s);
  const collapsed: string[] = [];
  for (const ch of chars) {
    if (ch === "，") {
      if (collapsed[collapsed.length - 1] === "，") continue;
      const prev = collapsed[collapsed.length - 1];
      if (prev === undefined || prev === "\n" || prev === "\r") continue;
    }
    collapsed.push(ch);
  }
  const res: string[] = [];
  for (let i = 0; i < collapsed.length; i++) {
    const ch = collapsed[i];
    if (ch === "，") {
      const next = collapsed[i + 1];
      if (next === undefined || next === "\n" || next === "\r") continue;
    }
    res.push(ch);
  }
  return res.join("");
}

/**
 * 词典文本是否可被 parseGlossary 正常读取（供 UI 决定是否显示「JSON 无效」warn）。
 * 空文本按「空词典」处理（不 warn）；顶层数组 [] 也容忍；null / 标量视为无效。
 */
export function isGlossaryTextValid(raw: string | null | undefined): boolean {
  if (typeof raw !== "string" || !raw.trim()) return true;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return false;
  }
  return parsed !== null && typeof parsed === "object";
}

/**
 * 稳定序列化：字段顺序固定（style / appearance / rewrite / banned），2 空格缩进，
 * 便于在 Textarea 里直接阅读编辑。保存前不依赖后端专用命令，走通用 upsert。
 */
export function toGlossaryText(entry: GlossaryEntry): string {
  const src = entry && typeof entry === "object" ? entry : emptyEntry();
  const rewrite_rules = (Array.isArray(src.rewrite_rules) ? src.rewrite_rules : []).map((r) => {
    const rule = r && typeof r === "object" ? r : ({} as GlossaryRule);
    const intent = typeof rule.intent === "string" ? rule.intent : "";
    const render = typeof rule.render === "string" ? rule.render : "";
    const note = typeof rule.note === "string" ? rule.note.trim() : "";
    return note ? { intent, render, note } : { intent, render };
  });
  const normalized: GlossaryEntry = {
    style_terms: Array.isArray(src.style_terms) ? src.style_terms : [],
    appearance_terms: Array.isArray(src.appearance_terms) ? src.appearance_terms : [],
    rewrite_rules,
    banned_terms: Array.isArray(src.banned_terms) ? src.banned_terms : [],
  };
  return JSON.stringify(normalized, null, 2);
}

/**
 * 术语条数（风格词 + 外观词 + 禁用词；改写规则单独计），供 UI 显示「N 条术语 / M 条改写规则」。
 * 用 parseGlossary 的输出调用即可，坏 JSON 解析为空词典时返回 0。
 */
export function countGlossary(entry: GlossaryEntry): number {
  if (!entry || typeof entry !== "object") return 0;
  return (
    (Array.isArray(entry.style_terms) ? entry.style_terms.length : 0) +
    (Array.isArray(entry.appearance_terms) ? entry.appearance_terms.length : 0) +
    (Array.isArray(entry.banned_terms) ? entry.banned_terms.length : 0)
  );
}

/** 改写规则的 UI 预览 chip：如「性感 → 修身剪裁，腰线流畅…」。 */
export function describeRewrite(rule: GlossaryRule, maxRender = 24): string {
  const r = rule && typeof rule === "object" ? rule : ({} as GlossaryRule);
  const intent = typeof r.intent === "string" && r.intent.trim() ? r.intent.trim() : "（未命名）";
  let render = typeof r.render === "string" && r.render.trim() ? r.render.trim() : "（空）";
  if (render.length > maxRender) render = `${render.slice(0, maxRender)}…`;
  return `${intent} → ${render}`;
}
