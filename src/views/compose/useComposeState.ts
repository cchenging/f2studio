/**
 * 合成页状态层：只管 useState / useRef 的持有，不做请求也不做派生。
 */
import { useRef, useState } from "react";
import type { ComposeResult, EpisodeProductionPlan, EpisodeStalenessReport, Shot } from "../../lib/api";
import { DEFAULT_OPTS, type ComposeOpts } from "./shared";

export interface BgmAsset {
  id: string;
  name?: string | null;
  path?: string | null;
}

export function useComposeState() {
  const [shots, setShots] = useState<Shot[]>([]);
  const [skip, setSkip] = useState<Record<string, boolean>>({});
  const [opts, setOpts] = useState<ComposeOpts>(DEFAULT_OPTS);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ComposeResult | null>(null);
  const [err, setErr] = useState("");
  /** 素材库里的 BGM 列表（与手填路径双通道） */
  const [bgmAssets, setBgmAssets] = useState<BgmAsset[]>([]);
  /** T4-1 脏标记：成片 / 分镜视频 / 静帧是否还跟当前素材一致（unknown ≠ 正常） */
  const [health, setHealth] = useState<EpisodeStalenessReport | null>(null);
  /** 统一就绪视图的唯一数据源：引擎的只读快照（向导 / 缺项清单共用同一份） */
  const [plan, setPlan] = useState<EpisodeProductionPlan | null>(null);
  /** 逐镜时间轴的输入草稿：数字框 / 路径框逐键输入时不发请求，onBlur 才提交 */
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  /** 试听用的 Audio 实例：同一时刻只放一条，切镜时先停上一条 */
  const previewRef = useRef<HTMLAudioElement | null>(null);
  /** 顶部「合成前缺项」横幅的展开态：默认收起，点一下才展开逐条缺项与跳转按钮 */
  const [gapBannerOpen, setGapBannerOpen] = useState(false);
  /** 定位条选中的镜头：点缩略图后高亮它那一行（只影响视觉，不改合成数据） */
  const [focusShotId, setFocusShotId] = useState("");

  const resultAnchor = useRef<HTMLDivElement | null>(null);
  const previewAnchor = useRef<HTMLDivElement | null>(null);
  const controlAnchor = useRef<HTMLDivElement | null>(null);
  const [flash, setFlash] = useState<"audio" | "final" | null>(null);

  return {
    shots,
    setShots,
    skip,
    setSkip,
    opts,
    setOpts,
    busy,
    setBusy,
    result,
    setResult,
    err,
    setErr,
    bgmAssets,
    setBgmAssets,
    health,
    setHealth,
    plan,
    setPlan,
    drafts,
    setDrafts,
    previewRef,
    gapBannerOpen,
    setGapBannerOpen,
    focusShotId,
    setFocusShotId,
    resultAnchor,
    previewAnchor,
    controlAnchor,
    flash,
    setFlash,
  };
}

export type ComposeState = ReturnType<typeof useComposeState>;