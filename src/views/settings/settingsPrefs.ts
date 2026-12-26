import { useCallback, useEffect, useState } from "react";
import { api, isTauri, type BackupResult, type ModelInfo, type ProviderConfig, type ProviderKind, type StorageInfo } from "../../lib/api";
import { confirmAction, notify, toastSticky } from "../../components/ui";
import { fmtSize } from "../../lib/utils";
import {
  KINDS,
  ProbeState,
  blank,
  TIERS,
  WORKSTATIONS,
  VENDORS,
  dirOf,
  healthOf,
  isLocalUrl,
  parseTestAt,
  testWhenText,
  STALE_DAYS,
  DAY_MS,
} from "./shared";

/** 本地偏好：制作档位与按工位指定通道（只写 localStorage，不改通道本身） */
export function useSettingsPrefs() {
  /** 制作档位与按工位通道：只存本地偏好，不改通道本身（改通道仍在下面「模型通道」里做） */
  const [tier, setTier] = useState<string>(() => localStorage.getItem("f2studio.tier") ?? "balanced");
  const [wsModels, setWsModels] = useState<Record<string, string>>(() => {
    try {
      return JSON.parse(localStorage.getItem("f2studio.workstationModels") ?? "{}") as Record<string, string>;
    } catch {
      return {};
    }
  });
  const saveTier = (v: string) => {
    setTier(v);
    localStorage.setItem("f2studio.tier", v);
  };
  const saveWsModel = (k: string, v: string) => {
    const next = { ...wsModels, [k]: v };
    setWsModels(next);
    localStorage.setItem("f2studio.workstationModels", JSON.stringify(next));
  };

  return { tier, setTier, wsModels, setWsModels, saveTier, saveWsModel };
}

export type SettingsPrefs = ReturnType<typeof useSettingsPrefs>;
