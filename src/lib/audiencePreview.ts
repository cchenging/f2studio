// G-30 观众视角预演：纯本地启发式评估（钩子/前3秒/节奏/结尾），不调外部模型。
// 与 Rust 端 src-tauri/src/audience_preview.rs 同口径。

export interface AudienceAdvice {
  score: number;
  advice: string[];
  [k: string]: unknown;
}

export interface AudiencePreviewResult {
  total: number;
  grade: string;
  shot_count: number;
  hook: AudienceAdvice;
  opening_3s: AudienceAdvice & { chars: number; cuts: number; text: string };
  pace: AudienceAdvice & { mean_sec: number; variance: number; overlong_shots: Array<{ shot_no: string; duration_sec: number }> };
  ending: AudienceAdvice;
  suggestions: string[];
  disclaimer: string;
}

const HOOK_Q = ["？", "?", "吗", "为什么", "怎么", "谁", "是不是", "凭什么", "哪来"];
const HOOK_CONFLICT = ["但", "却", "突然", "竟然", "居然", "被", "追", "杀", "背叛", "反转", "危机", "失控", "逼", "打", "抢", "夺", "消失", "威胁"];
const HOOK_NUMBER = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "一", "二", "三", "十", "百", "千", "万", "亿", "年", "天", "秒"];
const HOOK_SUSPENSE = ["秘密", "真相", "原来", "没人", "背后", "谜", "到底", "隐", "暗", "失踪", "不该", "不可能", "第一次", "最后一次", "竟然"];
const ENDING_HOOK = ["？", "?", "下集", "待续", "未完", "究竟", "会怎样", "为什么", "竟", "居然", "原来", "真相", "秘密", "反转", "猜", "关注", "评论", "下一秒", "还没"];
const FLAT_ENDING = ["剧终", "完", "结束", "就此结束", "平静地"];
const OVERLONG_SEC = 8;

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function clean(s: string): string {
  return s.replace(/\s/g, "");
}

function hits(s: string, words: string[]): string[] {
  return words.filter((w) => s.includes(w));
}

function linesOf(script: string): string[] {
  return script
    .split(/[\n。！？;；]/)
    .map((l) => l.trim().replace(/^[-*#[]+/, "").trim())
    .filter(Boolean);
}

export function hookEval(first: string): AudienceAdvice {
  const question = hits(first, HOOK_Q);
  const conflict = hits(first, HOOK_CONFLICT);
  const number = hits(first, HOOK_NUMBER);
  const suspense = hits(first, HOOK_SUSPENSE);
  const kinds = [question, conflict, number, suspense].filter((x) => x.length > 0).length;
  const chars = clean(first).length;
  const brevity = chars > 0 && chars <= 32 ? 12 : chars <= 50 ? 5 : 0;
  const advice: string[] = [];
  if (!question.length) advice.push("首句加一个反问或悬念提问，给观众一个必须看下去的理由");
  if (!conflict.length) advice.push("把冲突前置到第一句：用「但 / 却 / 突然 / 竟然」制造反转或危机");
  if (!number.length) advice.push("塞入一个具体数字（时间 / 金额 / 人数），比形容词更抓眼球");
  if (!suspense.length) advice.push("埋一个信息缺口（真相 / 秘密 / 背后 / 没人知道），不要在开场交代太满");
  if (!brevity) advice.push("首句压到 32 字以内，开场信息别铺太满");
  return {
    score: round1(Math.min(100, 25 + kinds * 17 + brevity)),
    hits: { question, conflict, number, suspense },
    advice,
  };
}

export function openingEval(lines: string[]): AudiencePreviewResult["opening_3s"] {
  let chars = 0;
  let cuts = 0;
  for (const line of lines) {
    if (cuts >= 2) break;
    chars += clean(line).length;
    cuts += 1;
  }
  const density = chars / 3;
  const charScore = density >= 5 && density <= 14 ? 60 : density >= 3 && density <= 18 ? 45 : density < 3 ? 25 : 35;
  const cutScore = cuts >= 2 ? 40 : cuts === 1 ? 28 : 18;
  const advice: string[] = [];
  if (density < 5) advice.push("前 3 秒信息偏空：把关键动作或台词提到开场，控制在 15–40 字");
  else if (density > 14) advice.push("前 3 秒台词过密：压缩到 40 字以内，给画面留呼吸");
  if (cuts < 2) advice.push("前 3 秒只有一个镜头：加一次快切（2 镜/3 秒）提高开场节奏");
  return {
    score: round1(Math.min(100, charScore + cutScore)),
    chars,
    cuts,
    text: lines.slice(0, 2).join(" ").slice(0, 80),
    advice,
  };
}

export function paceEval(durations: number[]): AudiencePreviewResult["pace"] {
  const n = durations.length;
  if (!n) {
    return {
      score: 0, mean_sec: 0, variance: 0, overlong_shots: [],
      advice: ["还没有镜头：先拆镜再评估节奏"],
    };
  }
  const mean = durations.reduce((a, b) => a + b, 0) / n;
  const variance = durations.reduce((a, b) => a + (b - mean) ** 2, 0) / n;
  const sd = Math.sqrt(variance);
  const overlong = durations
    .map((d, i) => ({ shot_no: `S${String(i + 1).padStart(2, "0")}`, duration_sec: round1(d) }))
    .filter((x) => x.duration_sec > OVERLONG_SEC);
  let score = 100 - Math.max(0, sd - 1.2) * 14 - overlong.length * 12;
  if (mean > 7) score -= (mean - 7) * 6;
  const advice: string[] = [];
  if (overlong.length) advice.push(`标记 ${overlong.length} 个超长镜（>8s）：拆成两镜或压短台词`);
  if (sd > 2) advice.push("镜头时长忽长忽短：把多数镜控制在 3–6s，单镜差异不超过 2s");
  if (mean > 7) advice.push("平均镜长偏慢：每 3–4 秒给一次画面或信息变化");
  if (!advice.length) advice.push("节奏稳定：保持当前镜长分布，重点打磨钩子与结尾");
  return {
    score: round1(Math.max(0, Math.min(100, score))),
    mean_sec: round1(mean),
    variance: round1(variance),
    overlong_shots: overlong,
    advice,
  };
}

export function endingEval(script: string): AudienceAdvice {
  const tail = linesOf(script).slice(-2).join(" ");
  const hook = hits(tail, ENDING_HOOK);
  const flat = hits(tail, FLAT_ENDING);
  let score = 25 + hook.length * 25;
  if (flat.some((w) => w === "剧终" || w === "完" || w === "结束") && !hook.length) score = 15;
  const advice: string[] = [];
  if (!hook.length) {
    advice.push("结尾留一个未解疑问或下集悬念（「究竟…」「下一秒…」）");
    advice.push("加一句互动引导：让观众猜后续或评论立场");
  }
  if (flat.length) advice.push("避免「剧终 / 完」式平收：把最后一镜停在悬念动作上");
  return { score: Math.min(100, score), hits: hook, flat, advice };
}

/** 纯函数：script 为成片脚本，durations 可传镜头时长表（空则按行本地估时）。 */
export function evaluateAudiencePreview(script: string, durations: number[] = []): AudiencePreviewResult {
  const ls = linesOf(script.trim());
  const hook = hookEval(ls[0] ?? "");
  const opening = openingEval(ls);
  const len = durations.length ? durations : ls.map((l) => {
    const c = clean(l);
    const bySpeech = /[：:]/.test(c) ? c.length / 4.2 : 0;
    return Math.max(1.5, Math.min(8, Math.max(bySpeech, c.length > 0 ? 2.6 : 1.8)));
  });
  const pace = paceEval(len);
  const ending = endingEval(script);
  const total = round1(hook.score * 0.35 + opening.score * 0.25 + pace.score * 0.20 + ending.score * 0.20);
  const grade = total >= 80 ? "优秀" : total >= 65 ? "良好" : total >= 50 ? "及格" : "待改";
  const suggestions: string[] = [];
  for (const src of [hook, opening, pace, ending]) {
    for (const a of src.advice) {
      if (!suggestions.includes(a)) suggestions.push(a);
    }
  }
  return {
    total,
    grade,
    shot_count: len.length,
    hook,
    opening_3s: opening,
    pace,
    ending,
    suggestions: suggestions.slice(0, 3),
    disclaimer: "本地启发式预演，非观众实测；仅供生成前自查",
  };
}
