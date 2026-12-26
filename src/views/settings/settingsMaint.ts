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

/** 本地维护：孤儿配音清理与图像通道参考图能力探测 */
export function useSettingsMaint() {
  const [refProbe, setRefProbe] = useState<Record<string, string>>({});
  const [refBusy, setRefBusy] = useState("");

  const [audioMsg, setAudioMsg] = useState("");
  const [audioBusy, setAudioBusy] = useState(false);

  /** 孤儿配音：先体检（幂等、不删），确认后才真删 */
  async function cleanupAudio() {
    setAudioMsg("");
    setAudioBusy(true);
    try {
      const dry = await api.audioCleanupOrphans(true);
      if (dry.orphans === 0) {
        setAudioMsg(`没有可清理的冗余文件（${dry.referenced} 个配音仍被引用）。`);
        return;
      }
      const list = dry.files.slice(0, 5).map((f) => f.path.split(/[\\/]/).pop()).join("、");
      const ok = await confirmAction({
        title: `删除 ${dry.orphans} 个冗余音频文件？`,
        desc: `共 ${(dry.bytes_total / 1024 / 1024).toFixed(1)} MB：\n${list}${dry.orphans > 5 ? " …" : ""}\n\n这些文件没有任何镜头引用，删除后不可恢复（进回收站）。`,
        confirmText: "删除",
        danger: true,
      });
      if (!ok) {
        setAudioMsg(`已取消，保留 ${dry.orphans} 个冗余文件。`);
        return;
      }
      const done = await api.audioCleanupOrphans(false);
      setAudioMsg(`已清理 ${done.deleted} 个冗余文件，释放 ${(done.freed_bytes / 1024 / 1024).toFixed(1)} MB。`);
    } catch (e) {
      const msg = String(e instanceof Error ? e.message : e);
      setAudioMsg(`清理失败：${msg}`);
      toastSticky({ tone: "err", text: `冗余缓存清理失败：${msg}` });
    } finally {
      setAudioBusy(false);
    }
  }

  /** 手动重新探测某图像通道是否支持参考图（edits） */
  async function probeRef(id: string) {
    setRefBusy(id);
    try {
      const r = await api.imageRefProbe(id);
      setRefProbe((m) => ({
        ...m,
        [id]: r.supports_reference
          ? `支持参考图（edits）${r.bytes ? ` · 返回 ${r.bytes} 字节` : ""}`
          : `不支持参考图：${r.error ?? "未知原因"}（不影响出图，当前一律纯文生图，人物一致性靠提示词里的外观硬约束）`,
      }));
    } catch (e) {
      setRefProbe((m) => ({ ...m, [id]: `探测失败：${String(e)}` }));
    } finally {
      setRefBusy("");
    }
  }

  return {
    refProbe, setRefProbe, refBusy, setRefBusy, audioMsg, setAudioMsg, audioBusy, setAudioBusy,
    cleanupAudio, probeRef,
  };
}

export type SettingsMaint = ReturnType<typeof useSettingsMaint>;
