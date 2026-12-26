/**
 * 立项与设定页 · 状态层：只持有 useState，不含 api 调用与派生计算。
 */
import { useState } from "react";
import type { LlmScene, ProviderConfig, TopicOption } from "../../../lib/api";
import { parseProjectConfig, type ProjectConfig, type Step } from "../../../lib/writing/shared";

export type PrepBusy = LlmScene | "apply" | "save" | "";

export function usePrepState({ initialStep }: { initialStep: Step | null }) {
  const [step] = useState<Step>(initialStep ?? "plan");
  const [providers, setProviders] = useState<ProviderConfig[]>([]);
  const [providerId, setProviderId] = useState("");
  const [busy, setBusy] = useState<PrepBusy>("");
  const [err, setErr] = useState("");
  const [info, setInfo] = useState("");

  const [brief, setBrief] = useState("");
  const [genre, setGenre] = useState("");
  const [platform, setPlatform] = useState("");
  const [stylePrompt, setStylePrompt] = useState("");
  const [epCount, setEpCount] = useState("12");
  const [topicDraft, setTopicDraft] = useState("");
  /** 核心卖点与爽点结构（PRD 页面 2）：与故事梗概一起构成「总策划案」 */
  const [sellingDraft, setSellingDraft] = useState("");
  const [planDraft, setPlanDraft] = useState("");
  const [topicOptions, setTopicOptions] = useState<TopicOption[]>([]);
  const [topicPick, setTopicPick] = useState(0);

  // —— aid 项目配置六字段（整包 JSON 存 project.config_json） ——
  const [cfg, setCfg] = useState<ProjectConfig>(() => parseProjectConfig(undefined));
  const [nameDraft, setNameDraft] = useState("");
  const [styleMoreOpen, setStyleMoreOpen] = useState(false);
  const [styleCat, setStyleCat] = useState<string>("全部");

  return {
    step,
    providers,
    setProviders,
    providerId,
    setProviderId,
    busy,
    setBusy,
    err,
    setErr,
    info,
    setInfo,
    brief,
    setBrief,
    genre,
    setGenre,
    platform,
    setPlatform,
    stylePrompt,
    setStylePrompt,
    epCount,
    setEpCount,
    topicDraft,
    setTopicDraft,
    sellingDraft,
    setSellingDraft,
    planDraft,
    setPlanDraft,
    topicOptions,
    setTopicOptions,
    topicPick,
    setTopicPick,
    cfg,
    setCfg,
    nameDraft,
    setNameDraft,
    styleMoreOpen,
    setStyleMoreOpen,
    styleCat,
    setStyleCat,
  };
}

export type PrepState = ReturnType<typeof usePrepState>;