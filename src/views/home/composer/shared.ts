/**
 * 首页输入条 · 常量与纯函数：模式胶囊、集数档位、快捷预设、点菜器词表与梗概骨架。
 */
import type { WorkspaceKey } from "../../../store";
import type { Genre } from "../mockHome";

/** 工作台跳转：统一走 f2-goto 自定义事件，供 App 层路由消费 */
export function goWorkspace(ws: WorkspaceKey, focus?: string, projectId?: string) {
  window.dispatchEvent(new CustomEvent("f2-goto", { detail: { ws, focus: focus ?? null, projectId: projectId ?? "" } }));
}

/** 一句话自动取名：去掉标点、截断到 12 字，空则用题材兜底 */
export function autoTitle(text: string, genre: Genre | "") {
  const clean = text.replace(/[，。！？、,.!?；;：:"'“”‘’（）()\[\]【】\s]+/g, " ").trim();
  const cut = clean.slice(0, 12).trim();
  if (cut) return cut;
  return genre ? `${genre}短剧` : "未命名短剧";
}

/** 集数档位：数字 = 建项目时直接建这么多集 */
export const EP_COUNTS = [1, 4, 8, 12, 24] as const;

/** 快捷标签：只保留能落地的两个预设，不再罗列未接入能力 */
export const QUICK_TAGS: {
  key: string;
  label: string;
  draft: string;
  epCount: number;
}[] = [
  {
    key: "movie",
    label: "单集大片",
    draft: "单集大片：开场即高峰，一分钟一个反转，最后一镜留悬念",
    epCount: 1,
  },
  {
    key: "series",
    label: "连续剧",
    draft: "连续短剧：全集一条主线，每集一个钩子，结尾必留悬念",
    epCount: 8,
  },
];

/** 模式胶囊：漫剧连载 / 品牌广告 / 爆款短片 / 口播带货（PRD 页面 1）：切模式只改提示语与默认体量，不改建项目链路 */
export const MODES: { key: string; label: string; placeholder: string; epCount?: number }[] = [
  { key: "drama", label: "漫剧连载", placeholder: "一句话说清主线：谁、遇上什么、每集留什么钩子", epCount: 8 },
  { key: "ad", label: "品牌广告", placeholder: "写清商品与卖点：卖给谁、解决什么痛点、最后一句行动号召", epCount: 1 },
  { key: "short", label: "爆款短片", placeholder: "一句话说清反转：开头误会什么，结尾翻成什么", epCount: 1 },
  { key: "talk", label: "口播带货", placeholder: "写清主播人设与货品：先戳什么痛点，再给什么证据", epCount: 1 },
];

/** 点菜器标签（PRD「无想法？点菜生成故事」）：不调模型，用标签拼出可编辑的梗概骨架 */
export const PICK_HEROES = ["外卖员", "赘婿", "宗门弃徒", "退婚新娘", "殡仪馆化妆师", "退休刑警"];
export const PICK_HOOKS = ["身份反转打脸", "极限时间压力", "系统降临", "记忆错位", "亲人失踪", "替身文学"];

/** 三条不同结构的梗概骨架：开局冲突 / 强压迫 / 身份反差，各给一个，不做重复改写 */
export function buildIdeas(genre: string, hero: string, hook: string) {
  const g = genre || "都市";
  return [
    {
      name: `${hero}·开局`,
      text: `${g}短剧：${hero}在开场三十秒内撞上一件不该发生的事（${hook}），为了保住眼前这点东西硬着头皮往前走。第一集结尾必须让他露一手，但代价是暴露了身份。`,
    },
    {
      name: `${hero}·强压迫`,
      text: `${g}短剧：${hero}被人当众踩到最低点（${hook}），三分钟内完成第一次反转，让踩他的人当场失语。中段设一道他跨不过去的坎，靠一个不起眼的小物件翻盘。`,
    },
    {
      name: `${hero}·身份反差`,
      text: `${g}短剧：所有人以为${hero}是来打杂的，实际上他手里握着能改结局的东西（${hook}）。全片靠信息差撑张力，最后一分钟让真相当着所有人揭开。`,
    },
  ];
}