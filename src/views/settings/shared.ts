/**
 * 设置页共享常量与纯函数（从原 SettingsView 原样搬出，语义未改）。
 * 面板与本文件都不新增后端命令，只做展示与本地计算。
 */
import type { ProviderConfig, ProviderKind } from "../../lib/api";

export const KINDS: { key: ProviderKind; label: string; hint: string }[] = [
  { key: "text", label: "文本", hint: "剧本、大纲、提示词润色" },
  { key: "image", label: "图像", hint: "镜头出图：纯文字出图，不吃参考图" },
  { key: "video", label: "视频", hint: "图生视频，单段 ≤12 秒" },
  { key: "tts", label: "语音", hint: "配音合成，需可商用音色" },
];

/** 常用厂商预设：选中即回填 base_url 与默认模型，只需再补 API Key */
/** 制作档位（PRD 页面 8）：只改默认取向，不锁死具体通道；真正用哪条通道由下面「按工位配置」决定 */
export const TIERS: { key: string; label: string; hint: string }[] = [
  { key: "fast", label: "极速试稿", hint: "先用便宜快的模型把结构跑通，定稿再换高档" },
  { key: "balanced", label: "均衡推荐", hint: "默认档：文本走快模型，画面走中档" },
  { key: "cinema", label: "电影精修", hint: "全程高档模型，慢但稳，适合交片前重跑" },
];

/** 四个工位与通道类型的对应（PRD §3.1 剧组工位） */
export const WORKSTATIONS: { key: string; label: string; kind: ProviderKind; hint: string }[] = [
  { key: "writer", label: "编剧与总控", kind: "text", hint: "大纲 / 正文 / 拆镜指令" },
  { key: "art", label: "美术与分镜生图", kind: "image", hint: "参考图 / 静帧" },
  { key: "video", label: "摄制视频", kind: "video", hint: "图生视频（带原生音效的通道优先）" },
  { key: "audio", label: "视听配音与音效", kind: "tts", hint: "台词配音 / 音效补全" },
];

export type Vendor = {
  key: string;
  name: string;
  base: string;
  models: Partial<Record<ProviderKind, string[]>>;
};

/** 厂家目录：先选厂家（自动带 Base URL），再从该厂家该能力的模型清单里挑 */
export const VENDORS: Vendor[] = [
  {
    key: "teleai",
    name: "中国电信 · 星辰",
    base: "https://api-maas.teleai.com.cn/v1",
    models: {
      text: ["Xing4.1-Preview"],
      image: ["Xing-Image2.0", "Xing-Image2.0-Subject", "Xing-Image2.0-Inpaint"],
      video: ["Xing-Video2.1"],
      tts: ["yixiaoling"],
    },
  },
  {
    key: "agnes",
    name: "Agnes AI",
    base: "https://apihub.agnes-ai.com/v1",
    models: { image: ["agnes-image-2.5-flash", "agnes-image-2.1-flash"] },
  },
  {
    key: "openai",
    name: "OpenAI",
    base: "https://api.openai.com/v1",
    models: {
      text: ["gpt-4o-mini", "gpt-4o", "gpt-4.1-mini"],
      image: ["gpt-image-1"],
      tts: ["tts-1", "gpt-4o-mini-tts"],
    },
  },
  {
    key: "deepseek",
    name: "DeepSeek",
    base: "https://api.deepseek.com/v1",
    models: { text: ["deepseek-chat", "deepseek-reasoner"] },
  },
  {
    key: "dashscope",
    name: "阿里 · 通义千问",
    base: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    models: {
      text: ["qwen-plus", "qwen-max", "qwen-turbo"],
      image: ["wanx2.1-t2i-turbo"],
      video: ["wanx2.1-t2v-turbo"],
    },
  },
  {
    key: "moonshot",
    name: "月之暗面 · Kimi",
    base: "https://api.moonshot.cn/v1",
    models: { text: ["moonshot-v1-8k", "moonshot-v1-32k"] },
  },
  {
    key: "zhipu",
    name: "智谱 GLM",
    base: "https://open.bigmodel.cn/api/paas/v4",
    models: { text: ["glm-4-flash", "glm-4-plus"], image: ["cogview-3-flash"] },
  },
  {
    key: "siliconflow",
    name: "硅基流动 SiliconFlow",
    base: "https://api.siliconflow.cn/v1",
    models: {
      text: ["Qwen/Qwen2.5-7B-Instruct", "deepseek-ai/DeepSeek-V3"],
      image: ["Kwai-Kolors/Kolors"],
      video: ["Wan-AI/Wan2.1-T2V-14B"],
      tts: ["FunAudioLLM/CosyVoice2-0.5B"],
    },
  },
  {
    key: "openrouter",
    name: "OpenRouter",
    base: "https://openrouter.ai/api/v1",
    models: { text: ["openai/gpt-4o-mini", "anthropic/claude-3.5-sonnet"] },
  },
  {
    key: "ollama",
    name: "Ollama（本地）",
    base: "http://127.0.0.1:11434/v1",
    models: { text: ["qwen2.5:14b", "llama3.1:8b"] },
  },
  {
    key: "custom",
    name: "自定义 / 其他中转",
    base: "",
    models: {},
  },
];


export const blank = (kind: ProviderKind): Partial<ProviderConfig> => ({
  kind,
  name: "",
  base_url: "",
  model: "",
  concurrency: 2,
  timeout_sec: 120,
  priority: 10,
  enabled: 1,
  price_in: 0,
  price_out: 0,
});

export type ProbeState = { ok: boolean; text: string };

/**
 * 本地 / 按量判定：**只依据 base_url**（ProviderConfig.base_url，src/lib/api.ts:233）。
 * 本地 = 跑在自己机器或局域网里（Ollama / ComfyUI / SD WebUI / magpie / Edge-TTS 的 local://），
 * 不需要 API Key、也不按 token 计费；其余一律算「按量」（走厂商 API，按 price_in/price_out 计费）。
 * 这个判定不新增后端字段，前端能看出来的就这些。
 */
export function isLocalUrl(base?: string): boolean {
  const u = String(base ?? "").trim().toLowerCase();
  if (!u) return false;
  if (u.startsWith("local://") || u.startsWith("file://")) return true;
  return /^https?:\/\/(127\.0\.0\.1|localhost|0\.0\.0\.0|\[::1\]|host\.docker\.internal)(:\d+)?(\/|$)/.test(u);
}

/** 取某个通道的绝对目录（用于「打开数据库目录」），Windows 反斜杠 */
export function dirOf(p?: string): string {
  const s = String(p ?? "");
  const i = Math.max(s.lastIndexOf("\\"), s.lastIndexOf("/"));
  return i > 0 ? s.slice(0, i) : s;
}

type HealthState = "ok" | "untested" | "nokey" | "fail";
export interface Health {
  state: HealthState;
  label: string;
  tone: "ok" | "warn" | "err" | "neutral";
  /** 徽章的 title：必须能说出「凭什么这么判」 */
  why: string;
}

/**
 * 通道健康四态。依据三个真实来源，按「证据新鲜度」排序：
 *   ① ProviderConfig.api_key_masked —— 有没有填 Key（后端 providers.rs 只回显尾号的 mask 串）
 *   ② 本次运行内 testProvider() 的返回值 —— 本次会话刚测出来的结果（最新证据）
 *   ③ provider_config.last_test_at / last_test_ok / last_test_msg —— 后端持久化的上次测试结论
 *
 * ③ 是「旧证据」：测试通过只代表那一刻这条通道是通的，之后可能改了 Key、欠费、服务下线。
 * 所以持久化结果不能变成永久绿灯——超过 STALE_DAYS 天一律降级为「已过期」，
 * 提示用户重测；徽章 title 里永远写明「什么时候测的、当时的原话是什么」。
 *
 * 判定顺序：缺密钥（压过一切历史）→ 本次结果 → 持久化结果（含过期降级）→ 未测。
 * 「不通」单独成一态：测试失败是**确凿的失败证据**，归进「未测」会撒谎。
 */
export const STALE_DAYS = 7;
export const DAY_MS = 24 * 60 * 60 * 1000;

/** 后端存的是本机时间串（"2026-12-11T12:00:00.000"）；解析不出来按「没有时间」处理 */
export function parseTestAt(s?: string): number | null {
  const raw = String(s ?? "").trim();
  if (!raw) return null;
  const t = new Date(raw).getTime();
  return Number.isFinite(t) ? t : null;
}

/** 历史时间的人话：2026-12-04 12:00（7 天前） */
export function testWhenText(atMs: number): string {
  const d = new Date(atMs);
  const days = Math.floor((Date.now() - atMs) / DAY_MS);
  const ago = days <= 0 ? "今天" : days === 1 ? "昨天" : `${days} 天前`;
  return `${d.toLocaleString()}（${ago}）`;
}

export function healthOf(p: ProviderConfig, r?: { ok: boolean; message: string; latency_ms: number }): Health {
  const local = isLocalUrl(p.base_url);
  const hasKey = !!String(p.api_key_masked ?? "").trim();
  // ① 缺密钥最高优先：没填 Key 时任何历史结果都不可信（换了 Key 也测不出来），
  //    所以哪怕上次显示可用，也要先把「缺密钥」摆出来。
  if (!local && !hasKey) {
    return {
      state: "nokey",
      label: "缺密钥",
      tone: "err",
      why: `「${p.name}」是按量通道但没有填 API Key，生成时会在鉴权处直接失败；点「编辑」补 Key`,
    };
  }
  // ② 本次会话刚测过：用最新结果
  if (r?.ok) {
    return {
      state: "ok",
      label: "可用",
      tone: "ok",
      why: `本次测试连接通过（${r.latency_ms}ms）${local ? " · 本地通道，不产生按量费用" : ""}`,
    };
  }
  if (r && !r.ok) {
    return { state: "fail", label: "不通", tone: "err", why: `本次测试连接失败：${r.message}。补好配置后点「测试连接」重测` };
  }

  // ③ 持久化结果：后端 last_test_* 写回的那次结论（重启后依然在）
  const atMs = parseTestAt(p.last_test_at);
  const hist = p.last_test_ok == null ? null : Number(p.last_test_ok);
  const histMsg = String(p.last_test_msg ?? "").trim();
  const when = atMs === null ? "" : testWhenText(atMs);
  const ageDays = atMs === null ? null : Math.floor((Date.now() - atMs) / DAY_MS);
  const stale = ageDays === null || ageDays > STALE_DAYS;
  if (hist === 1) {
    // 过期后不再当「可用」：只保留「上次可用」这个事实，并说明是旧证据
    return {
      state: "ok",
      label: stale ? `上次可用 · 已过期${ageDays === null ? "" : ` ${ageDays} 天`}` : "上次可用",
      tone: stale ? "warn" : "ok",
      why:
        `${histMsg || "上次测试连接通过"}${when ? ` · 测试时间 ${when}` : " · 没有记录测试时间"}` +
        (stale
          ? `。超过 ${STALE_DAYS} 天视为过期证据，点「测试连接」重新确认`
          : `。这是持久化的上次结果，点「测试连接」可刷新`),
    };
  }
  if (hist === 0) {
    return {
      state: "fail",
      label: "不通",
      tone: "err",
      why:
        `上次测试失败${when ? `（${when}）` : ""}：${histMsg || "原因未记录"}。` +
        (stale ? "这条失败证据已经过期，补好配置后点「测试连接」重测" : "补好配置后点「测试连接」重测"),
    };
  }
  // ④ 既没本次结果、也没有持久化结果 = 从未测过
  return {
    state: "untested",
    label: "未测",
    tone: "warn",
    why: "还没有测过这个通道：既没有本次会话的测试结果，库里也没有上次测试的记录——点「测试连接」可确认是否真的能用",
  };
}

/**
 * 数据目录的**定性**描述：安全设计上界面不显示路径与库文件名，
 * 只说「这是哪一类目录」，具体位置交给「打开目录」按钮。
 */
export function rootKindText(store?: { is_default?: boolean } | null): string {
  if (!store) return "尚未读到数据目录";
  return store.is_default ? "软件目录的 data 文件夹" : "用户数据目录（自定义位置）";
}
