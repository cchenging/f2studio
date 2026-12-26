import type { SettingPayload } from "./api";

/**
 * 设定文本框的手动整理清洗层。
 *
 * 与后端 src-tauri/src/llm.rs 的 clean_json_text / balanced_slice 同口径：
 * 剥 markdown 围栏、去行注释与块注释、去尾逗号、配平括号取第一个完整对象、
 * 修全角引号与字符串内裸换行。
 *
 * 存在意义：解析失败后页面会把上游原始返回灌进文本框，用户手改完点「设定入库」时，
 * 前端也必须能解析这段文本，否则「手改再入库」这条路走不通。
 */

/**
 * 手动整理文本的清洗层：与后端 llm.rs 的 clean_json_text 同口径。
 * 只用于「用户改了文本框再点设定入库」这条路径，避免前端比后端更严格导致改完仍失败。
 */
export function cleanDraftJson(input: string, aggressive: boolean): string {
  let out = "";
  let inStr = false;
  let quote = '"';
  let esc = false;
  for (let i = 0; i < input.length; i += 1) {
    const c = input[i];
    if (inStr) {
      if (esc) {
        out += c;
        esc = false;
      } else if (c === "\\") {
        out += c;
        esc = true;
      } else if (quote === '"' && c === '"') {
        out += '"';
        inStr = false;
      } else if (quote !== '"' && (c === "\u201d" || c === "\u201c" || c === '"')) {
        out += '"';
        inStr = false;
      } else if (c === "\n") {
        out += "\\n";
      } else if (c === "\r") {
        // 裸 CR 丢弃
      } else if (c === "\t") {
        out += "\\t";
      } else if (aggressive && (c === "\u201c" || c === "\u201d")) {
        out += '\\"';
      } else {
        out += c;
      }
      continue;
    }
    if (c === "/" && input[i + 1] === "/") {
      while (i < input.length && input[i] !== "\n") i += 1;
      continue;
    }
    if (c === "/" && input[i + 1] === "*") {
      i += 2;
      while (i + 1 < input.length && !(input[i] === "*" && input[i + 1] === "/")) i += 1;
      i += 1;
      continue;
    }
    if (c === ",") {
      let j = i + 1;
      while (j < input.length && /\s/.test(input[j])) j += 1;
      if (input[j] === "}" || input[j] === "]") continue; // 尾逗号丢掉
      out += ",";
      continue;
    }
    if (c === '"') {
      inStr = true;
      quote = '"';
      out += '"';
      continue;
    }
    if (c === "\u201c") {
      inStr = true;
      quote = "\u201c";
      out += '"';
      continue;
    }
    if (c === "\u201d") {
      out += '"';
      continue;
    }
    if (c === "\uff1a") {
      out += out.trimEnd().endsWith('"') ? ":" : c;
      continue;
    }
    if (c === "\uff0c") {
      out += ",";
      continue;
    }
    if (c === "\uff5b") {
      out += "{";
      continue;
    }
    if (c === "\uff5d") {
      out += "}";
      continue;
    }
    if (c === "\uff3b") {
      out += "[";
      continue;
    }
    if (c === "\uff3d") {
      out += "]";
      continue;
    }
    out += c;
  }
  return out;
}

/** 配平括号取第一个完整对象，而不是「首个 { 到末个 }」。 */
export function balancedObjectText(s: string): string | null {
  let depth = 0;
  let inStr = false;
  let esc = false;
  let start = -1;
  for (let i = 0; i < s.length; i += 1) {
    const c = s[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === "{") {
      if (depth === 0) start = i;
      depth += 1;
    } else if (c === "}" && depth > 0) {
      depth -= 1;
      if (depth === 0 && start >= 0) return s.slice(start, i + 1);
    }
  }
  return null;
}


/**
 * 手动整理后的文本容错解析：与后端 extract_json 的清洗口径对齐，
 * 让用户把围栏/注释/尾逗号/多余解说的文本改一改就能直接入库，不用再跑一次模型。
 */
export function parseSettingDraft(text: string): SettingPayload | null {
  const asPayload = (v: unknown): SettingPayload | null => {
    if (!v || typeof v !== "object") return null;
    if (Array.isArray(v)) {
      return v.length === 1 && typeof v[0] === "object" && v[0] ? (v[0] as SettingPayload) : null;
    }
    return v as SettingPayload;
  };
  const tryParse = (str: string): SettingPayload | null => {
    try {
      return asPayload(JSON.parse(str));
    } catch {
      return null;
    }
  };
  const raw = String(text ?? "").trim();
  if (!raw) return null;
  const direct = tryParse(raw);
  if (direct) return direct;

  const fences = [...raw.matchAll(/```[a-zA-Z]*\s*([\s\S]*?)```/g)].map((m) => m[1]);
  const cands = [...(fences.length ? [fences[fences.length - 1]] : []), raw];
  for (const cand of cands) {
    for (const aggressive of [false, true]) {
      const cleaned = cleanDraftJson(cand, aggressive);
      const hit = tryParse(cleaned.trim());
      if (hit) return hit;
      const slice = balancedObjectText(cleaned);
      if (slice) {
        const hit2 = tryParse(slice);
        if (hit2) return hit2;
      }
    }
  }
  return null;
}
