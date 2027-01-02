/**
 * 模型能力声明与限制（2027-01-01 老板口径：「每个模型能力也标注好限制好」）。
 *
 * 与后端 src-tauri/src/media.rs 的 video_caps / is_deprecated_video_model 同口径：
 * 这里是设置页与模型选择器的展示/禁选依据；真正送进请求的能力判断在后端，
 * 避免前端展示一套、后端实际发另一套。
 */
import type { ProviderKind } from "../../lib/api";

export type VideoCaps = {
  /** reference_image 上限；0 = 不支持资产参考图 */
  reference_image: number;
  first_frame: boolean;
  last_frame: boolean;
      /** 目前没有已适配的视频参考视频通道 */
  reference_video: boolean;
  ratio: string;
  resolution: string;
  duration: string;
  note: string;
  /** 兼容字段（当前视频模型均可用，恒为 false/缺省） */
  deprecated?: boolean;
};

const REF_CAPS: VideoCaps = {
  reference_image: 6,
  first_frame: true,
  last_frame: true,
  reference_video: false,
  ratio: "9:16",
  resolution: "720P",
  duration: "0.9–15 秒",
  note: "参考图≤6（Base64 reference_image）+ 首/尾帧；9:16；720P；0.9–15 秒；不支持参考视频",
};

const V21_CAPS: VideoCaps = {
  reference_image: 0,
  first_frame: true,
  last_frame: true,
  reference_video: false,
  ratio: "9:16",
  resolution: "720P",
  duration: "5–15 秒（整数秒）",
  note: "仅首/尾帧；input.media 仅公网 URL，本地帧需配置 frame_public_base，否则跳过；不支持参考图；5–15 整数秒",
};

const TELEAI_FRAME_CAPS: VideoCaps = {
  reference_image: 0,
  first_frame: true,
  last_frame: true,
  reference_video: false,
  ratio: "9:16",
  resolution: "720P",
  duration: "5–15 秒（整数秒）",
  note: "仅首/尾帧（input.media 仅公网 URL，本地帧需配置 frame_public_base，否则跳过）；不支持参考图；5–15 整数秒",
};

const GENERIC_CAPS: VideoCaps = {
  reference_image: 0,
  first_frame: false,
  last_frame: false,
  reference_video: false,
  ratio: "9:16",
  resolution: "按通道默认",
  duration: "2–10 秒（整数秒）",
  note: "通用视频通道：仅文字提示词，未接参考图/首尾帧；生成不保证角色与场景一致性",
};

/** 已知视频模型的能力清单（按模型名，大小写不敏感；只放视频模型） */
export const VIDEO_MODEL_CAPS: Record<string, VideoCaps> = {
  "Xing-Video2.0-Reference": REF_CAPS,
  "Xing-Video2.1": V21_CAPS,
  "wanx2.1-t2v-turbo": GENERIC_CAPS,
  "Wan-AI/Wan2.1-T2V-14B": GENERIC_CAPS,
};

/** 已弃用模型：2027-01-01 最新老板口径——Xing-Video2.1 恢复可选，不再标弃用/用不了 */
export function isDeprecatedModel(_kind: ProviderKind, _model?: string | null): boolean {
  return false;
}

/**
 * 某视频模型的能力声明；未收录模型按 channel base_url 与后端 media.rs::video_caps 同口径兜底：
 * - base_url 含 videogenreferencebl 或模型名含 reference → Reference 通道；
 * - base_url 是电信（teleai.com.cn / xingchenvideogen / video-synthesis）→ 仅首/尾帧；
 * - 其它 → 通用纯文字。
 */
export function videoCapsOf(model?: string | null, baseUrl?: string | null): VideoCaps {
  const m = String(model ?? "").trim();
  const hit = Object.entries(VIDEO_MODEL_CAPS).find(([k]) => k.toLowerCase() === m.toLowerCase());
  if (hit) return hit[1];
  const base = String(baseUrl ?? "").trim().toLowerCase();
  if (base.includes("videogenreferencebl") || m.toLowerCase().includes("reference")) return REF_CAPS;
  if (base.includes("teleai.com.cn") || base.includes("xingchenvideogen") || base.includes("video-synthesis")) {
    return TELEAI_FRAME_CAPS;
  }
  return GENERIC_CAPS;
}

/** UI 能力标注：短标签 + 完整说明 + 是否禁用新选 */
export function capabilityOf(
  kind: ProviderKind,
  model?: string | null,
  baseUrl?: string | null,
): { short: string; full: string; disabled: boolean; deprecated: boolean } {
  const m = String(model ?? "").trim();
  if (kind === "video") {
    const c = videoCapsOf(m, baseUrl);
    const short = c.deprecated
      ? "已弃用"
      : c.reference_image > 0
        ? `参考图≤${c.reference_image}`
        : c.first_frame
          ? "仅首/尾帧"
          : "纯文字";
    const inputs = [
      c.reference_image > 0 ? `参考图≤${c.reference_image}张` : "参考图不支持",
      c.first_frame ? "首帧支持" : "首帧不支持",
      c.last_frame ? "尾帧支持" : "尾帧不支持",
      c.reference_video ? "参考视频支持" : "参考视频不支持",
    ].join(" · ");
    return {
      short,
      full: `${m || "未指定模型"}：${inputs} · ${c.ratio} · ${c.resolution} · ${c.duration}。${c.note}`,
      disabled: !!c.deprecated,
      deprecated: !!c.deprecated,
    };
  }
  if (kind === "image") {
    if (!m) {
      return { short: "", full: "先勾选模型后显示能力说明", disabled: false, deprecated: false };
    }
    const lower = m.toLowerCase();
    const base = String(baseUrl ?? "").toLowerCase();
    const teleai = lower.includes("image") && (base.includes("teleai.com.cn") || base.includes("teleagi.cn"));
    if (teleai) {
      // 2027-01-01 核对实际实现：电信三款图像模型都走同一条异步纯文生图接口（不传 model、
      // 无参考图/蒙版字段）；Subject/Inpaint 协议未接，不能标成支持参考图。
      const subject = lower.includes("subject");
      const inpaint = lower.includes("inpaint");
      const prefix = subject
        ? "Subject 参考主体协议未接"
        : inpaint
          ? "Inpaint 蒙版协议未接"
          : "纯文生图";
      const detail = "当前实际均为纯文生图：仅文字 prompt；7 种画幅比例；固定 1 张 highres；不支持参考图/局部重绘";
      return {
        short: "纯文生图",
        full: `${m}：${prefix}；${detail}`,
        disabled: false,
        deprecated: false,
      };
    }
    const ref = lower.includes("subject") || lower.includes("inpaint") || lower.includes("2.5") || lower.includes("gpt-image");
    if (ref) {
      return {
        short: "可能支持参考图",
        full: `${m}：非电信 OpenAI 兼容通道；参考图/局部重绘走 edits 或 generations 链路（是否支持以通道实测为准，失败会自动降级纯文生图）`,
        disabled: false,
        deprecated: false,
      };
    }
    return {
      short: "纯文生图",
      full: `${m}：非电信 OpenAI 兼容通道按文字提示词出图；未声明参考图输入，参考图/局部重绘以通道实测为准`,
      disabled: false,
      deprecated: false,
    };
  }
  return { short: "", full: "", disabled: false, deprecated: false };
}
