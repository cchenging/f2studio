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

/** 存储与备份：库位置、可移植工程路径统计、项目备份、打开目录 */
export function useSettingsStorage() {
  useEffect(() => {
    void api
      .projectPathsReport()
      .then(setPathStat)
      .catch(() => setPathStat(null));
  }, []);

  /** 本地存储维护：孤儿配音清理（2026-12-16 由「音画同步」页底部搬到设置，属存储维护、与单集参数无关） */
  /** 可移植工程：路径统计 + 导出/还原结果 */
  const [pathStat, setPathStat] = useState<{ absolute: number; relative: number } | null>(null);
  const [portableMsg, setPortableMsg] = useState("");
  const [portableBusy, setPortableBusy] = useState(false);

  const [info, setInfo] = useState<{ name: string; version: string; db_path: string; runtime: string } | null>(null);

  // 存储位置
  const [store, setStore] = useState<StorageInfo | null>(null);
  const [storeBusy, setStoreBusy] = useState(false);
  /** 备份项目：进行中 / 最近一次结果 */
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupResult, setBackupResult] = useState<BackupResult | null>(null);
  const [backupErr, setBackupErr] = useState("");
  const [backupCopied, setBackupCopied] = useState(false);

  const loadStore = useCallback(async () => {
    try {
      setStore(await api.storage());
    } catch {
      setStore(null);
    }
  }, []);

  async function changeRoot() {
    try {
      const dir = await api.pickDirectory();
      if (!dir) return;
      const ok = await confirmAction({
        title: "切换存储位置？",
        desc: `把数据库、导出成片与素材迁到：\n${dir}\n\n旧目录里的文件会复制过去，不会删除。`,
        confirmText: "切换",
      });
      if (!ok) return;
      setStoreBusy(true);
      const r = await api.setStorageRoot(dir);
      setStore(r);
      await loadStore();
      await notify(r.message ?? "已切换存储位置");
    } catch (e) {
      toastSticky({ tone: "err", text: `切换存储位置失败：${String(e)}（仍在原目录，数据未动）` });
    } finally {
      setStoreBusy(false);
    }
  }

  async function resetRoot() {
    const ok = await confirmAction({
      title: "恢复到默认存储位置？",
      desc: "恢复到软件目录下的 data 目录。现有数据会复制过去，不会删除。",
      confirmText: "恢复",
    });
    if (!ok) return;
    setStoreBusy(true);
    try {
      const r = await api.resetStorageRoot();
      setStore(r);
      await loadStore();
      await notify(r.message ?? "已恢复默认");
    } catch (e) {
      await notify(`恢复失败：${String(e)}`);
    } finally {
      setStoreBusy(false);
    }
  }

  async function openDir(dir?: string) {
    if (!dir) return;
    try {
      await api.openDirectory(dir);
    } catch (e) {
      await notify(`打开失败：${String(e)}`);
    }
  }

  /**
   * 备份项目：调后端 `project_backup`，它内部先 checkpoint 再 `VACUUM INTO`，
   * 产出的是**单文件完整库**（不需要连带 -wal/-shm），且会与源库核对项目数。
   * 备份文件名带秒级时间戳，连点两次也不会互相覆盖（后端会加 -2 后缀）。
   */
  async function backupProject() {
    setBackupBusy(true);
    setBackupErr("");
    setBackupResult(null);
    setBackupCopied(false);
    try {
      const r = await api.backupProject();
      setBackupResult(r);
      // 备份会写磁盘，库大小/时间会变，顺手刷新一下存储信息
      await loadStore();
    } catch (e) {
      setBackupErr(String(e));
    } finally {
      setBackupBusy(false);
    }
  }

  async function copyBackupPath() {
    const p = backupResult?.path;
    if (!p) return;
    try {
      await navigator.clipboard.writeText(p);
      setBackupCopied(true);
      window.setTimeout(() => setBackupCopied(false), 1600);
    } catch {
      setBackupErr("复制失败：浏览器拒绝了剪贴板权限");
    }
  }


  // 面板按组取用：这里把组件作用域里的全部状态与处理器一次性交出去

  return {
    info, setInfo, store, setStore, storeBusy, setStoreBusy,
    backupBusy, setBackupBusy, backupResult, setBackupResult, backupErr, setBackupErr, backupCopied, setBackupCopied,
    pathStat, setPathStat, portableMsg, setPortableMsg, portableBusy, setPortableBusy,
    loadStore, changeRoot, resetRoot, openDir, backupProject, copyBackupPath,
  };
}

export type SettingsStorage = ReturnType<typeof useSettingsStorage>;
