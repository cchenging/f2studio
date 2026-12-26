/**
 * 角色造型的结构化字段（look）—— G-17 角色一致性到 IP 级的唯一来源。
 *
 * 为什么要有这一层：以前造型只有一条 40-70 字的 appearance 字符串，模型只能写
 * 「穿冲锋衣」这种上装，下装与鞋完全空白，出图时下半身全靠自由发挥（实测出过没裤子的图）。
 * 现在拆成九项（含性别），其中六项为必填：性别 / 年龄段 / 发型发色 / 上装 / 下装 / 鞋。
 * 缺任何一项都不得生成锚点、不得出定妆图——这是「IP 级一致」的硬门槛，不是建议。
 *
 * 拼锚点时按固定顺序（gender → age → body → face → hair → top → bottom → shoes → extras），
 * 同一份 look 永远拼出逐字相同的一段话，跨集/跨管线复用，保证造型段落 100% 一致。
 */
export type LookGender = "male" | "female" | "other" | "";

export type Look = {
  /** 性别：male / female / other（与 character.gender 同码；锚点里渲染成「男性/女性/其他」） */
  gender: LookGender | string;
  /** 年龄段，例：二十七八岁 */
  age: string;
  /** 体型，例：偏瘦、肩窄 */
  body: string;
  /** 脸型与五官特征，例：窄长脸、左眉尾旧疤 */
  face: string;
  /** 发型发色，例：短寸黑发、发际线偏高 */
  hair: string;
  /** 上装：版型/颜色/材质 */
  top: string;
  /** 下装：裤或裙，版型/颜色/材质 */
  bottom: string;
  /** 鞋：类型/颜色/磨损 */
  shoes: string;
  /** 配饰与标志性细节，例：右手工兵铲、左手红绳 */
  extras: string;
};

export const EMPTY_LOOK: Look = {
  gender: "",
  age: "",
  body: "",
  face: "",
  hair: "",
  top: "",
  bottom: "",
  shoes: "",
  extras: "",
};

export const GENDER_OPTIONS: { v: "male" | "female" | "other"; t: string }[] = [
  { v: "male", t: "男" },
  { v: "female", t: "女" },
  { v: "other", t: "其他" },
];

/** 拼锚点时的固定顺序（与后端 look.rs 约定一致，不许调换） */
export const LOOK_ORDER: (keyof Look)[] = [
  "gender",
  "age",
  "body",
  "face",
  "hair",
  "top",
  "bottom",
  "shoes",
  "extras",
];

/** 6 项必填（性别 / 年龄段 / 发型发色 / 上装 / 下装 / 鞋）：缺项即阻断锚点生成与定妆出图 */
export const LOOK_REQUIRED: (keyof Look)[] = ["gender", "age", "hair", "top", "bottom", "shoes"];
export const LOOK_REQUIRED_TOTAL = LOOK_REQUIRED.length;

const LABEL: Record<keyof Look, string> = {
  gender: "性别",
  age: "年龄段",
  body: "体型",
  face: "脸型五官",
  hair: "发型发色",
  top: "上装",
  bottom: "下装",
  shoes: "鞋",
  extras: "配饰细节",
};

export function lookLabel(key: keyof Look): string {
  return LABEL[key];
}

/** 性别归一：把模型/旧数据常见的写法收成 male / female / other；认不出返回空串 */
export function normalizeGender(raw: unknown): LookGender {
  const t = String(raw ?? "").trim().toLowerCase();
  if (!t) return "";
  if (t === "male" || t === "m" || t === "男" || t === "男性") return "male";
  if (t === "female" || t === "f" || t === "女" || t === "女性") return "female";
  if (t === "other" || t === "其他" || t === "中性") return "other";
  return "";
}

/** 锚点里性别怎么读出来（不把 male/female 这种编码直接写进中文提示词） */
export function genderWord(raw: unknown): string {
  const g = normalizeGender(raw);
  if (g === "male") return "男性";
  if (g === "female") return "女性";
  if (g === "other") return "其他";
  return "";
}

/** 解析库里存的 look_json；脏数据当空处理，不抛错 */
export function parseLook(raw?: string | null): Look {
  const text = String(raw ?? "").trim();
  if (!text) return { ...EMPTY_LOOK };
  try {
    const v = JSON.parse(text) as Partial<Look>;
    const out = { ...EMPTY_LOOK };
    for (const k of LOOK_ORDER) {
      out[k] = String(v?.[k] ?? "").trim();
    }
    out.gender = normalizeGender(out.gender);
    return out;
  } catch {
    return { ...EMPTY_LOOK };
  }
}

/** 把模型返回的 look 对象归一成 Look（不认识的值当空，性别收码） */
export function normalizeLookObject(raw: unknown): Look {
  const v = (raw ?? {}) as Partial<Record<keyof Look, unknown>>;
  const out = { ...EMPTY_LOOK };
  for (const k of LOOK_ORDER) {
    out[k] = String(v?.[k] ?? "").trim();
  }
  out.gender = normalizeGender(out.gender);
  return out;
}

/** 序列化写库 */
export function stringifyLook(look: Look): string {
  const out: Partial<Look> = {};
  for (const k of LOOK_ORDER) out[k] = String(look[k] ?? "").trim();
  return JSON.stringify(out);
}

/** 按固定顺序拼成出图锚点；空项跳过，但必填项缺失会被 lookGaps 报出来 */
export function lookToAnchor(look: Look): string {
  return LOOK_ORDER.map((k) => {
    if (k === "gender") return genderWord(look.gender);
    return String(look[k] ?? "").trim();
  })
    .filter(Boolean)
    .join("，");
}

/** 还缺哪些必填项（返回中文标签，给界面与提示语用） */
export function lookGaps(look: Look): string[] {
  return LOOK_REQUIRED.filter((k) => {
    if (k === "gender") return !normalizeGender(look.gender);
    return !String(look[k] ?? "").trim();
  }).map((k) => LABEL[k]);
}

/** 必填项已填几项（卡片上展示 IP 造型完整度用） */
export function lookFilled(look: Look): number {
  return LOOK_REQUIRED_TOTAL - lookGaps(look).length;
}

/** 是否所有字段都空（用于判断能否从旧 appearance 反填） */
export function lookIsEmpty(look: Look): boolean {
  return LOOK_ORDER.every((k) => !String(look[k] ?? "").trim());
}

/** 从旧的 appearance 字符串兜底反填：整段塞进 extras，避免用户面对空表单 */
export function lookFromAppearance(appearance?: string | null): Look {
  const text = String(appearance ?? "").trim();
  const out = { ...EMPTY_LOOK };
  if (text) out.extras = text;
  return out;
}

/** 角色行 → Look：优先 look_json；性别空时读 character.gender 兜底；全空时把旧 appearance 带进 extras */
export function lookFromCharacter(
  row?: {
    look_json?: string | null;
    appearance?: string | null;
    gender?: string | null;
  } | null,
): Look {
  const parsed = parseLook(row?.look_json);
  if (lookIsEmpty(parsed)) {
    const app = String(row?.appearance ?? "").trim();
    if (app) parsed.extras = app;
  }
  if (!parsed.gender) {
    const g = normalizeGender(row?.gender);
    if (g) parsed.gender = g;
  }
  return parsed;
}

export interface LookGate {
  ok: boolean;
  gaps: string[];
  /** 不通过时可直接给 toast / 按钮 title 用的完整阻断语 */
  message: string;
}

/** 造型完整度闸门：6 项必填缺任何一项都返回 ok=false 与中文阻断语 */
export function lookGate(look: Look): LookGate {
  const gaps = lookGaps(look);
  if (gaps.length === 0) return { ok: true, gaps: [], message: "" };
  return {
    ok: false,
    gaps,
    message: `造型不完整（还缺 ${gaps.join("、")}）：先在「造型」补齐 6 项必填（性别 / 年龄段 / 发型发色 / 上装 / 下装 / 鞋）再生成锚点或出定妆图`,
  };
}
