/**
 * 剧集管理抽屉 · 状态层：只持有 useState，不发请求、不做派生。
 */
import { useState } from "react";
import type { EpMgrTab, MgrAssetRow } from "../../../lib/writing/shared";

export function useEpMgrState() {
  const [tab, setTab] = useState<EpMgrTab>("episodes");
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [assets, setAssets] = useState<MgrAssetRow[]>([]);
  const [assetsLoading, setAssetsLoading] = useState(false);

  return {
    tab,
    setTab,
    busy,
    setBusy,
    msg,
    setMsg,
    err,
    setErr,
    assets,
    setAssets,
    assetsLoading,
    setAssetsLoading,
  };
}

export type EpMgrState = ReturnType<typeof useEpMgrState>;