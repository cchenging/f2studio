import { StylePreset } from "./types";

/* ============================================================
 * 项目配置（对齐 aid-studio 项目配置页 GlobalSetting 的字段集合）
 * 枚举顺序与 aid 源码一致；整包以 JSON 存 project.config_json
 * ============================================================ */

export const WORK_TYPES = ["单集大片", "连续剧"] as const;

export const ASPECT_RATIOS: { value: string; label: string }[] = [
  { value: "9:16", label: "9:16 竖版" },
  { value: "16:9", label: "16:9 横版" },
  { value: "1:1", label: "1:1 方形" },
  { value: "4:3", label: "4:3 复古" },
  { value: "3:4", label: "3:4 竖屏" },
  { value: "21:9", label: "21:9 宽银幕" },
];

export const SCRIPT_TYPES = ["原创剧本", "改编剧本"] as const;

export const MODEL_STRATEGIES = ["质量优先", "速度优先"] as const;

export const CREATION_MODES = ["全自动", "半自动", "手动"] as const;

export const GENRE_PRESETS = ["都市异能爽剧", "修仙玄幻", "悬疑反转", "甜宠恋爱", "末世废土", "科幻赛博", "古装权谋", "搞笑日常"];

export const PLATFORM_PRESETS = ["抖音/快手竖屏", "视频号竖屏", "B站横屏", "小红书竖屏", "YouTube Shorts"];

export const EP_COUNT_PRESETS = ["6", "12", "24", "36"];

export const BRIEF_PRESETS = [
  "外卖员靠保温箱横穿修仙界",
  "被裁员的中年人捡到一块能暂停时间的手表",
  "相亲软件匹配到三百年后的自己",
  "殡仪馆夜班师能听见尸体说最后一句话",
];

export const STYLE_PRESETS = ["国漫厚涂", "日系赛璐璐", "写实电影感", "3D 卡通渲染", "水墨国风", "赛博霓虹"];

export const STYLE_LIBRARY: StylePreset[] = [
  { key: "cine-real", name: "写实电影", category: "电影感", prompt: "写实电影质感，真实光影层次，自然肤色，浅景深，35mm 胶片颗粒", from: "#2b2b2b", to: "#6f6250" },
  { key: "cine-wide", name: "电影宽银幕", category: "电影感", prompt: "电影宽银幕构图，冷暖对撞光，画面上留出字幕安全区", from: "#0f1b2a", to: "#3f6f8f" },
  { key: "cine-hk", name: "港风复古", category: "电影感", prompt: "港风复古色调，霓虹招牌与湿街道，高对比柔焦", from: "#1b1208", to: "#c9a227" },
  { key: "cine-noir", name: "黑色电影", category: "电影感", prompt: "黑白高对比，硬光侧影，烟雾与雨夜", from: "#0a0a0a", to: "#a0a0a0" },
  { key: "cine-scifi", name: "硬核科幻", category: "电影感", prompt: "硬科幻工业质感，冷蓝金属，体积光，空气微尘", from: "#05121f", to: "#00d1ff" },
  { key: "cine-doc", name: "纪录片", category: "电影感", prompt: "纪录片写实观感，自然光，轻微手持晃动感", from: "#23262b", to: "#8a8f98" },
  { key: "cine-thriller", name: "悬疑暗调", category: "电影感", prompt: "低饱和暗调，阴影吞掉主体轮廓，单一硬光源", from: "#0d0d0f", to: "#4a5a6a" },
  { key: "anim-jp", name: "日系动画", category: "动画", prompt: "日式赛璐璐动画，清透色彩，柔和阴影，干净线条", from: "#ffd3e0", to: "#7fb3ff" },
  { key: "anim-3d", name: "3D 卡通", category: "动画", prompt: "三维卡通渲染，圆润造型，饱和明快配色", from: "#ffb347", to: "#ff6f91" },
  { key: "anim-clay", name: "定格黏土", category: "动画", prompt: "定格黏土质感，可见手指捏痕，暖光棚拍", from: "#f6d5c3", to: "#b07a5a" },
  { key: "anim-heal", name: "萌系治愈", category: "动画", prompt: "治愈系暖调，软光过渡，圆润可爱造型", from: "#fff6dd", to: "#ffbe76" },
  { key: "sty-ink", name: "国风水墨", category: "风格化", prompt: "水墨晕染，大量留白构图，宣纸质感", from: "#e8e2d4", to: "#3a3a3a" },
  { key: "sty-cyber", name: "赛博朋克", category: "风格化", prompt: "赛博霓虹，紫粉光源，湿润反光地面", from: "#0b1026", to: "#7b2ff7" },
  { key: "sty-vapor", name: "蒸汽波", category: "风格化", prompt: "蒸汽波配色，粉紫渐变，网格与复古故障感", from: "#7f5af0", to: "#2cb67d" },
  { key: "sty-waste", name: "废土荒野", category: "风格化", prompt: "废土末世，沙尘黄调，锈迹与破败质感", from: "#3b2f2a", to: "#c27b3a" },
  { key: "sty-oil", name: "油画质感", category: "风格化", prompt: "厚涂油画笔触，颜料堆积感，古典侧光", from: "#4a2c1a", to: "#d9a05b" },
  { key: "sty-fairy", name: "梦幻童话", category: "风格化", prompt: "童话柔光，粉彩配色，体积光晕", from: "#ffe9f3", to: "#b48cf2" },
  { key: "sty-gothic", name: "暗黑哥特", category: "风格化", prompt: "哥特暗黑，冷月光，尖顶与玫瑰窗元素", from: "#08080a", to: "#5c1a1a" },
  { key: "sty-neon", name: "都市霓虹", category: "风格化", prompt: "都市夜景霓虹，高饱和光污染，湿冷街面反光", from: "#12002e", to: "#ff2e88" },
  { key: "retro-ancient", name: "古装写实", category: "复古", prompt: "古装写实，自然光，木石布料质感，低饱和", from: "#2f1e14", to: "#a8743a" },
  { key: "retro-youth", name: "青春日系", category: "复古", prompt: "日系青春胶片，过曝高光，青蓝阴影，柔光颗粒", from: "#eaf6ff", to: "#a8d8ea" },
];

export const STYLE_CATEGORIES = ["全部", "电影感", "动画", "风格化", "复古"] as const;

/** 风格缩略图：src/assets/styles/<key>.jpg 真实图片，构建期由 vite 打成 URL。 */
export const STYLE_THUMBS = import.meta.glob<string>("../../../assets/styles/*.jpg", {
  eager: true,
  query: "?url",
  import: "default",
});

export function styleThumb(key: string): string | undefined {
  const hit = Object.keys(STYLE_THUMBS).find((p) => p.endsWith("/" + key + ".jpg"));
  return hit ? STYLE_THUMBS[hit] : undefined;
}
