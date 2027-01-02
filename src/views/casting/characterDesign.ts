/**
 * 内置「角色设计」提示词模板（生成前可选，中文/英文 × 3 种）。
 *
 * 生成结果是分段结构：首行模板名 → 【面部特写】→【三视图】→【局部细节】(4-6 格) →【画风】
 * →（文字描述版）【文字描述】→ 一致性锁句。局部细节按角色特征自动挑 4-6 格，一格一物。
 * 带入的选题/大纲/剧本/分镜/已采用参考图/相关镜头仅作「生成提示词」时的参考输入，绝不写进最终提示词。
 * 纯函数模块：不依赖 React / Tauri，测试可直接 transpile 后调用。
 */
import { parseCharacterCard, type CharacterCardRow } from "./characterCard";
import type { Look } from "../../lib/look";

export type DesignLang = "zh" | "en";

export interface CharacterDesignTemplate {
  id: string;
  name: string;
  shortName: string;
  lang: DesignLang;
  withDetail: boolean;
  withBio: boolean;
}

export const CHARACTER_DESIGN_TEMPLATES: CharacterDesignTemplate[] = [
  {
    id: "design_plain_zh",
    name: "短漫剧-角色设计-特写+三视图 · 中文",
    shortName: "特写+三视图",
    lang: "zh",
    withDetail: false,
    withBio: false,
  },
  {
    id: "design_plain_en",
    name: "短漫剧-角色设计-特写+三视图 · 英文",
    shortName: "Face Close-up + Three-View Turnaround",
    lang: "en",
    withDetail: false,
    withBio: false,
  },
  {
    id: "design_detail_zh",
    name: "短漫剧-角色设计-特写+三视图+局部细节 · 中文",
    shortName: "特写+三视图+局部细节",
    lang: "zh",
    withDetail: true,
    withBio: false,
  },
  {
    id: "design_detail_en",
    name: "短漫剧-角色设计-特写+三视图+局部细节 · 英文",
    shortName: "Face Close-up + Three-View Turnaround + Detail Cells",
    lang: "en",
    withDetail: true,
    withBio: false,
  },
  {
    id: "design_bio_zh",
    name: "短漫剧-角色设计-特写+三视图+局部细节+文字描述 · 中文",
    shortName: "特写+三视图+局部细节+文字描述",
    lang: "zh",
    withDetail: true,
    withBio: true,
  },
  {
    id: "design_bio_en",
    name: "短漫剧-角色设计-特写+三视图+局部细节+文字描述 · 英文",
    shortName: "Face Close-up + Three-View Turnaround + Detail Cells + Character Bio",
    lang: "en",
    withDetail: true,
    withBio: true,
  },
];

export const DEFAULT_DESIGN_TEMPLATE_ID = "design_detail_zh";

export function templateOf(id?: string | null): CharacterDesignTemplate {
  return CHARACTER_DESIGN_TEMPLATES.find((t) => t.id === id) ?? CHARACTER_DESIGN_TEMPLATES[2];
}

export const DEFAULT_NEGATIVE_PROMPT =
  "多余手指，畸形手，换脸，五官不一致，三视图不一致，服装不一致，缺下装，缺鞋，裁切脚部，文字，字幕，水印，logo，模糊，低清晰度，噪点，过曝，多人，分屏";

export const DESIGN_CONSISTENCY_LOCK =
  "一致性锁：面部特写、三视图与全部局部细节必须来自同一人物、同一套服装与配色，不得换脸、换发型、换服装主色或增减标志性配饰；三视图脚底对齐、体型完全一致。";

export const DESIGN_CONSISTENCY_LOCK_EN =
  "Consistency lock: the face close-up, three-view turnaround and every detail cell must depict the same character in the same outfit and palette; no face swap, hairstyle change, outfit color change or added/removed signature accessories; feet aligned across all three views.";

interface DetailCellSpec {
  key: string;
  zh: string;
  en: string;
  cues: string[];
  textureZh: string;
  textureEn: string;
}

/** 局部细节候选池：按角色已有信息命中特征，自动挑最有辨识度的 4-6 格 */
export const DETAIL_CELL_POOL: DetailCellSpec[] = [
  {
    key: "hair_ornament",
    zh: "发饰",
    en: "Hair ornament",
    cues: ["发饰", "发夹", "发带", "簪", "头巾", "帽", "束发", "辫", "发绳"],
    textureZh: "写清材质（金属/布艺/皮革）、磨损与固定方式，只画已设定的那一件",
    textureEn: "specify material texture (metal / fabric / leather), surface wear and fastening; only the established piece",
  },
  {
    key: "eyes",
    zh: "眼部与瞳色",
    en: "Eyes and iris",
    cues: ["瞳", "眼", "虹膜", "眉", "疤", "近视", "眼镜"],
    textureZh: "写清瞳色、虹膜纹理、眉形与眼睑皮肤材质质感，不新增设定外妆容",
    textureEn: "specify iris color, iris texture, brow hair texture and eyelid detail; no invented makeup",
  },
  {
    key: "hands",
    zh: "手部",
    en: "Hands",
    cues: ["手", "指", "指甲", "手套", "茧", "老茧", "握"],
    textureZh: "写清指节骨相、茧痕/旧疤/手套缝线与材质纹理，手指数量正确",
    textureEn: "specify knuckle structure, skin texture, calluses / scars / glove stitching texture, correct finger count",
  },
  {
    key: "accessory",
    zh: "随身配饰",
    en: "Signature accessory",
    cues: ["项链", "耳环", "腕表", "腰带", "挂件", "肩章", "徽章", "配饰", "钥匙"],
    textureZh: "一格一物，写清金属氧化材质、皮革压纹或织物编织纹理与佩戴位置",
    textureEn: "one item per cell; specify surface texture such as metal patina, leather grain or fabric weave and placement",
  },
  {
    key: "collar_cuff",
    zh: "衣领袖口",
    en: "Collar and cuffs",
    cues: ["领", "袖", "扣", "缝线", "刺绣", "拉链", "上装", "冲锋衣", "衬衫", "外套"],
    textureZh: "写清面料织纹、领口结构、纽扣/拉链材质与袖口磨白或污渍",
    textureEn: "specify fabric weave texture, collar construction, button / zipper material texture and cuff wear or stains",
  },
  {
    key: "shoes",
    zh: "鞋履",
    en: "Footwear",
    cues: ["鞋", "靴", "鞋底", "鞋带", "履"],
    textureZh: "写清鞋型、皮革或帆布材质纹理、鞋底磨损与泥渍，与全身视角同款",
    textureEn: "specify shoe type, leather / canvas texture, sole wear texture and mud, identical to full-body views",
  },
  {
    key: "marks",
    zh: "纹身与痕迹",
    en: "Tattoo and marks",
    cues: ["纹身", "胎记", "旧疤", "伤痕", "印记", "疤"],
    textureZh: "写清位置、轮廓、颜色深浅与皮肤材质纹理，不新增设定外图案",
    textureEn: "specify position, contour, pigment depth and skin texture detail; no invented patterns",
  },
  {
    key: "prop",
    zh: "职业道具",
    en: "Signature prop",
    cues: ["道具", "刀", "枪", "灯", "尺", "笔", "箱", "工具", "本", "哨", "令"],
    textureZh: "一格一物，写清材质、包浆/划痕、握持方式与职业用途",
    textureEn: "one item per cell; specify material texture, patina / scratches, grip and professional use",
  },
];

export interface DetailCell {
  key: string;
  title: string;
  titleEn: string;
  line: string;
}

/** 按角色文本自动挑 4-6 格局部细节；命中有辨识度的特征越多，格数越靠上限 */
export function detailCellsOf(text: string, lang: DesignLang = "zh", explicitCount?: number): DetailCell[] {
  const src = String(text ?? "");
  const hits = DETAIL_CELL_POOL.map((spec) => ({
    spec,
    score: spec.cues.reduce((n, cue) => (src.includes(cue) ? n + 1 : n), 0),
  }));
  const distinct = hits.filter((x) => x.score > 0).length;
  const auto = Math.min(6, 4 + (distinct >= 4 ? 1 : 0) + (distinct >= 6 ? 1 : 0));
  const count = Math.min(6, Math.max(4, Number(explicitCount) || auto));
  const picked = [...hits]
    .sort((a, b) => b.score - a.score || DETAIL_CELL_POOL.indexOf(a.spec) - DETAIL_CELL_POOL.indexOf(b.spec))
    .slice(0, count)
    .map((x) => x.spec);
  return picked.map((spec) => ({
    key: spec.key,
    title: lang === "en" ? spec.en : spec.zh,
    titleEn: spec.en,
    line:
      lang === "en"
        ? `${spec.en}: ${spec.textureEn}.`
        : `${spec.zh}：${spec.textureZh}。`,
  }));
}

/** 从 9 行角色卡 + look + 描述里凑出具体可见信息，避免空话 */
function visibleTraits(cardText: string, look?: Look | null) {
  const f = parseCharacterCard(cardText);
  const pick = (...xs: (string | null | undefined)[]) => xs.map((x) => String(x ?? "").trim()).filter(Boolean).join("，");
  const face = pick(look?.face, f.外貌 ? f.外貌.slice(0, 60) : "");
  const hair = pick(look?.hair, f.外貌 ? f.外貌.split(/[，,]/).find((x) => /发|头/.test(x)) ?? "" : "");
  const outfit = pick(look?.top, look?.bottom, look?.shoes, look?.extras, f.外貌);
  const body = pick(look?.age, look?.body, f.年龄);
  return { f, face, hair, outfit, body };
}

export interface CharacterDesignInput {
  templateId: string;
  characterCard: string;
  look?: Look | null;
  genre?: string;
  style?: string;
  world?: string;
  // 以下字段仅作「生成提示词」时的参考输入（交给 LLM 场景），绝不写入最终提示词文本
  adoptedRef?: string;
  shotRefs?: string;
  customReq?: string;
  include?: { topic?: boolean; outline?: boolean; script?: boolean; storyboard?: boolean };
  topic?: string;
  outline?: string;
  script?: string;
  storyboard?: string;
  detailCells?: DetailCell[];
}

/** 确定性分段模板组装：模板可选、中英双语、局部细节 4-6 格，测试与模型不可用时的唯一兜底 */
export function buildCharacterDesignPrompt(input: CharacterDesignInput): string {
  const tpl = templateOf(input.templateId);
  const zh = tpl.lang === "zh";
  const { f, face, hair, outfit, body } = visibleTraits(input.characterCard, input.look);
  const cells = input.detailCells?.length
    ? input.detailCells
    : tpl.withDetail
      ? detailCellsOf(`${input.characterCard}\n${outfit}\n${input.customReq ?? ""}`, tpl.lang)
      : [];
  const style = String(input.style ?? "").trim();
  const genre = String(input.genre ?? "").trim();
  const world = String(input.world ?? "").trim();
  const name = f.姓名 || "该角色";

  const lines: string[] = [tpl.shortName];
  if (zh) {
    lines.push(
      "【面部特写】" +
        `角色 ${name} 的正面面部特写：${body || "年龄与体型按剧本设定"}；脸型与五官 ${face || "按角色设定写清脸型、眉眼、鼻梁与下颌轮廓"}；` +
        `发型发色 ${hair || "按角色设定写清发丝走向与发色"}；肤色与皮肤纹理（毛孔、瑕疵、旧痕）具体可见；` +
        "中性神情，不夸张表情；柔和平光加一侧轮廓光，暗部保留细节，不磨皮、不美颜、不网红脸。",
    );
    lines.push(
      "【三视图】" +
        "同一人物正面、侧面、背面并排成一张设定板，三人脚底对齐、头顶留白一致；" +
        `体型 ${body || "完全一致"}，发型 ${hair || "完全一致"}，服装 ${outfit || "按角色设定完全一致"}；` +
        "自然站立姿态、双臂放松下垂，三视图之间不得换装、换色、换发型或改变年龄感；全身完整入镜，上装、下装、鞋齐全。",
    );
    if (tpl.withDetail) {
      lines.push("【局部细节】");
      cells.slice(0, 6).forEach((c, i) => lines.push(`${i + 1}. ${c.line}`));
    }
    lines.push(
      "【画风】" +
        `${[style, genre, world].filter(Boolean).join("；") || "按项目既定画风"}；` +
        "质感落到面料、皮革、金属与皮肤的具体纹理，色调统一，主光方向与明暗层次明确；无文字、无水印、无品牌标识。",
    );
    if (tpl.withBio) {
      lines.push(
        "【文字描述】" +
          `人物小传与身份气质：定位 ${f.定位 || "按剧本"}，公开身份 ${f.公开身份 || "按剧本"}，性格 ${f.性格 || "按剧本"}，核心动机 ${f.核心动机 || "按剧本"}；` +
          "写法落到职业处境、说话习惯与穿着来历，不堆砌空泛形容词，不与画面文字混排。",
      );
    }
    if (String(input.customReq ?? "").trim()) {
      lines.push(`【补充要求】${String(input.customReq).trim()}`);
    }
    lines.push(DESIGN_CONSISTENCY_LOCK);
  } else {
    lines.push(
      "[Face Close-up] " +
        `Front face close-up of ${name}: ${body || "age and build per script"}; facial structure and features ${face || "specify face shape, brows, eyes, nose and jaw"}; ` +
        `hair ${hair || "specify hairstyle and hair color"}; visible skin texture (pores, blemishes, scars); neutral expression; ` +
        "soft key light plus one rim light, detailed shadows, no airbrushing, no beauty filter.",
    );
    lines.push(
      "[Three-View Turnaround] " +
        "Front, side and back views of the same character side by side, feet aligned on the same baseline with equal headroom; " +
        `identical build ${body || "throughout"}, hair ${hair || "throughout"} and outfit ${outfit || "throughout"}; ` +
        "relaxed standing pose, arms down; no outfit, color, hairstyle or age change across views; full body in frame including top, bottoms and shoes.",
    );
    if (tpl.withDetail) {
      lines.push("[Detail Cells]");
      cells.slice(0, 6).forEach((c, i) => lines.push(`${i + 1}. ${c.line}`));
    }
    lines.push(
      "[Art Style] " +
        `${[style, genre, world].filter(Boolean).join("; ") || "follow project art style"}; ` +
        "concrete fabric, leather, metal and skin textures, unified palette, defined key light and shadow hierarchy; no text, no watermark, no branding.",
    );
    if (tpl.withBio) {
      lines.push(
        "[Character Bio] " +
          `Role ${f.定位 || "per script"}, public identity ${f.公开身份 || "per script"}, personality ${f.性格 || "per script"}, motivation ${f.核心动机 || "per script"}; ` +
          "ground the description in occupation, social standing and speech habits, no vague adjectives.",
      );
    }
    if (String(input.customReq ?? "").trim()) {
      lines.push(`[Additional Request] ${String(input.customReq).trim()}`);
    }
    lines.push(DESIGN_CONSISTENCY_LOCK_EN);
  }
  return lines.join("\n");
}

/** 校验分段提示词是否具备模板要求的全部段落（测试与生成后自检共用） */
export function requiredSectionsOf(templateId: string): string[] {
  const tpl = templateOf(templateId);
  const zh = tpl.lang === "zh";
  const out = zh ? ["【面部特写】", "【三视图】", "【画风】"] : ["[Face Close-up]", "[Three-View Turnaround]", "[Art Style]"];
  if (tpl.withDetail) out.push(zh ? "【局部细节】" : "[Detail Cells]");
  if (tpl.withBio) out.push(zh ? "【文字描述】" : "[Character Bio]");
  return out;
}

export function hasRequiredSections(text: string, templateId: string): boolean {
  const t = String(text ?? "");
  return t.startsWith(templateOf(templateId).shortName) && requiredSectionsOf(templateId).every((s) => t.includes(s));
}

/** 带入复选项：点击「生成提示词」时把勾选项拼进 LLM 输入（不写死固定文案） */
export const DESIGN_CONTEXT_OPTIONS = [
  { key: "topic", label: "选题", field: "topic" },
  { key: "outline", label: "大纲", field: "outline" },
  { key: "script", label: "剧本", field: "script" },
  { key: "storyboard", label: "分镜", field: "storyboard" },
] as const;

export type DesignContextKey = (typeof DESIGN_CONTEXT_OPTIONS)[number]["key"];
