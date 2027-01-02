/**
 * 设置页共享常量与纯函数（从原 SettingsView 原样搬出，语义未改）。
 * 面板与本文件都不新增后端命令，只做展示与本地计算。
 */
import type { ProviderConfig, ProviderKind } from "../../lib/api";

export const KINDS: { key: ProviderKind; label: string; hint: string; badge: string }[] = [
  { key: "text", label: "文本", hint: "写大纲、剧本、改提示词，就用这一类模型", badge: "文" },
  { key: "image", label: "图像", hint: "按文字描述画镜头画面；电信预置三款当前均为纯文生图（Subject/Inpaint 协议未接），非电信兼容通道才可能支持参考图/局部重绘", badge: "图" },
  { key: "video", label: "视频", hint: "把参考图/首尾帧变成动态镜头；要一致性就选支持参考图的通道（如 Xing-Video2.0-Reference）", badge: "视频" },
  { key: "tts", label: "语音", hint: "给角色配音，请选可商用的音色服务", badge: "语音" },
];

/** 常用厂商预设：选中即回填 base_url 与默认模型，只需再补 API Key */
export type Vendor = {
  key: string;
  name: string;
  base: string;
  /** 官方品牌域名（抓 logo 时优先用；可选，未填则后端按 base_url 派生裸域兜底） */
  logo_host?: string;
  models: Partial<Record<ProviderKind, string[]>>;
};

/** 厂家目录：先选厂家（自动带 Base URL），再从该厂家该能力的模型清单里挑 */
export const VENDORS: Vendor[] = [
  {
    key: "teleai",
    name: "中国电信 · 星辰",
    base: "https://api-maas.teleai.com.cn/v1",
    logo_host: "www.teleai.com.cn",
    models: {
      text: ["Xing4.1-Preview"],
      image: ["Xing-Image2.0", "Xing-Image2.0-Subject", "Xing-Image2.0-Inpaint"],
      // 内置视频目录：厂商 /models 不返回时也靠这里补上（Reference 与 2.1 都可勾选）
      // Reference：参考图≤6（Base64 reference_image）+ 首/尾帧；2.1：仅首/尾帧（公网 URL），不吃资产参考图
      video: ["Xing-Video2.0-Reference", "Xing-Video2.1"],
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
    logo_host: "openai.com",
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
    logo_host: "www.deepseek.com",
    models: { text: ["deepseek-chat", "deepseek-reasoner"] },
  },
  {
    key: "dashscope",
    name: "阿里 · 通义千问",
    base: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    logo_host: "qwen.ai",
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
    logo_host: "moonshot.cn",
    models: { text: ["moonshot-v1-8k", "moonshot-v1-32k"] },
  },
  {
    key: "zhipu",
    name: "智谱 GLM",
    base: "https://open.bigmodel.cn/api/paas/v4",
    logo_host: "bigmodel.cn",
    models: { text: ["glm-4-flash", "glm-4-plus"], image: ["cogview-3-flash"] },
  },
  {
    key: "siliconflow",
    name: "硅基流动 SiliconFlow",
    base: "https://api.siliconflow.cn/v1",
    logo_host: "siliconflow.cn",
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
    logo_host: "openrouter.ai",
    models: { text: ["openai/gpt-4o-mini", "anthropic/claude-3.5-sonnet"] },
  },
  {
    key: "ollama",
    name: "Ollama（本地）",
    base: "http://127.0.0.1:11434/v1",
    logo_host: "ollama.com",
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

/** 取某个数据目录（用于「打开数据库目录」），Windows 反斜杠 */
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
 * 连接状态四态。依据三个真实来源，按「证据新鲜度」排序：
 *   ① ProviderConfig.api_key_masked —— 有没有填 Key（后端 providers.rs 只回显尾号的 mask 串）
 *   ② 本次运行内 testProvider() 的返回值 —— 本次会话刚测出来的结果（最新证据）
 *   ③ provider_config.last_test_at / last_test_ok / last_test_msg —— 后端持久化的上次测试结论
 *
 * ③ 是「旧证据」：测试通过只代表那一刻这个服务是通的，之后可能改了 Key、欠费、服务下线。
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
      why: `「${p.name}」需要 API Key，还没填；生成时会因鉴权失败，点「配置」补上 Key`,
    };
  }
  // ② 本次会话刚测过：用最新结果
  if (r?.ok) {
    return {
      state: "ok",
      label: "可用",
      tone: "ok",
      why: `本次连接通过（${r.latency_ms}ms）${local ? " · 本地服务，不产生按量费用" : ""}`,
    };
  }
  if (r && !r.ok) {
    return { state: "fail", label: "不通", tone: "err", why: `本次连接失败：${r.message}。补好配置后保存会再测一次` };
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
        `${histMsg || "上次连接通过"}${when ? ` · 测试时间 ${when}` : " · 没有记录测试时间"}` +
        (stale
          ? `。超过 ${STALE_DAYS} 天视为过期证据，保存配置时会再测一次`
          : `。这是上次保存时的连接结果`),
    };
  }
  if (hist === 0) {
    return {
      state: "fail",
      label: "不通",
      tone: "err",
      why:
        `上次连接失败${when ? `（${when}）` : ""}：${histMsg || "原因未记录"}。` +
        (stale ? "这条失败证据已经过期，补好配置后保存会重测" : "补好配置后保存会重测"),
    };
  }
  // ④ 既没本次结果、也没有持久化结果 = 从未测过
  return {
    state: "untested",
    label: "待验证",
    tone: "warn",
    why: "还没有测过这个服务：既没有本次会话的结果，库里也没有上次测试记录——首次保存后会自动测一次",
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
