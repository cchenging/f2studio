/**
 * 合成页动作层：逐镜字段保存、草稿提交、全部重置、跑合成。
 * 只做副作用，不持有 UI 展开态。
 */
import { useCallback } from "react";
import type { Dispatch, SetStateAction } from "react";
import { api, type ComposeResult, type Shot } from "../../lib/api";
import { confirmAction, toast, toastSticky } from "../../components/ui";
import { useApp } from "../../store";
import { buildSrt, gotoWorkspace, numOr, type ComposeOpts } from "./shared";

type AppEpisode = ReturnType<typeof useApp>["episode"];

export interface ComposeActionsParams {
  episode: AppEpisode;
  shots: Shot[];
  setShots: Dispatch<SetStateAction<Shot[]>>;
  drafts: Record<string, string>;
  setDrafts: Dispatch<SetStateAction<Record<string, string>>>;
  opts: ComposeOpts;
  busy: boolean;
  setBusy: Dispatch<SetStateAction<boolean>>;
  setErr: Dispatch<SetStateAction<string>>;
  setResult: Dispatch<SetStateAction<ComposeResult | null>>;
  active: Shot[];
  load: () => Promise<void>;
  reloadEpisodes: ReturnType<typeof useApp>["reloadEpisodes"];
}

export function useComposeActions({
  episode,
  shots,
  setShots,
  drafts,
  setDrafts,
  opts,
  busy,
  setBusy,
  setErr,
  setResult,
  active,
  load,
  reloadEpisodes,
}: ComposeActionsParams) {
  /** 逐镜时间轴：把单个镜头的一个字段写回 shot 表（乐观更新 + 失败回滚） */
  const updateShotField = useCallback(
    async (id: string, field: keyof Shot, value: string | number | null) => {
      const before = shots;
      setShots((rows) => rows.map((s) => (s.id === id ? { ...s, [field]: value } : s)));
      try {
        await api.upsert<Shot>("shot", { ...before.find((s) => s.id === id), id, [field]: value });
      } catch (e) {
        setShots(before);
        toast({ tone: "err", text: `逐镜时间轴保存失败：${String(e instanceof Error ? e.message : e)}` });
      }
    },
    [shots, setShots],
  );

  /** 数字框 / 路径框的草稿提交（onBlur）：数字为空写 null（自动），否则写数值 */
  const commitDraft = useCallback(
    (id: string, field: "transition_sec" | "sfx_volume" | "sfx_path") => {
      const key = `${id}:${field}`;
      const raw = (drafts[key] ?? "").trim();
      setDrafts((d) => {
        const next = { ...d };
        delete next[key];
        return next;
      });
      if (field === "sfx_path") {
        void updateShotField(id, field, raw || null);
      } else {
        void updateShotField(id, field, raw === "" ? null : numOr(raw, 0));
      }
    },
    [drafts, setDrafts, updateShotField],
  );

  /** 全部重置为跟随全集：只清转场三字段，不碰音效 */
  const resetTimeline = useCallback(() => {
    void (async () => {
      const confirmed = await confirmAction({
        title: "恢复跟随全集默认？",
        desc: "把本集所有镜头的「入点转场 / 叠化秒 / 字幕」清空。音效不受影响。",
        confirmText: "清空",
        danger: true,
      });
      if (!confirmed) return;
      let ok = 0;
      let fail = 0;
      for (const s of shots) {
        try {
          await api.upsert<Shot>("shot", { ...s, transition: "", transition_sec: null, subtitle_mode: "" });
          ok += 1;
        } catch {
          fail += 1;
        }
      }
      await load();
      toast({ tone: fail ? "warn" : "ok", text: `已重置 ${ok} 镜为跟随全集${fail ? `，${fail} 镜失败` : ""}` });
    })();
  }, [shots, load]);

  const runCompose = useCallback(async () => {
    if (!episode || busy) return;
    setBusy(true);
    setErr("");
    setResult(null);
    try {
      // G-22：有已保存且未过期的人工字幕轴时优先采用它，否则回退自动 buildSrt；
      // 关闭烧字幕时整段不传。字幕正文交给后端落盘成真 srt 再烧录。
      let srtText = "";
      if (opts.subtitle) {
        let applied = false;
        try {
          const axis = await api.subtitleAxisSrt(episode.id);
          if (axis.applied && String(axis.srt_text ?? "").trim()) {
            srtText = axis.srt_text;
            applied = true;
            toast({ tone: "ok", text: `合成采用人工逐句对轴：${axis.cue_count ?? "?"} 句` });
          } else if (axis.note && axis.note.includes("过期")) {
            toast({ tone: "warn", text: axis.note, ttl: 9000 });
          }
        } catch (e) {
          toast({
            tone: "warn",
            text: `读取人工字幕轴失败，回退自动对轴：${String(e instanceof Error ? e.message : e)}`,
          });
        }
        if (!applied) srtText = buildSrt(active);
      }
      const r = await api.composeRender(episode.id, {
        width: 1080,
        height: 1920,
        fps: 30,
        srtText: srtText || undefined,
        bgmPath: opts.bgmPath.trim() || undefined,
        bgmVolume: opts.bgmVolume,
        subtitle: opts.subtitle,
        includeVoice: opts.includeVoice,
        transition: opts.transition,
        subtitleStyle: opts.subtitleStyle,
      });
      setResult(r);
      void load();
      // 成片已回写 episode：刷新一次，让「上次成片」立刻显示这次的产出（重开应用也读同一批字段）
      if (episode) void reloadEpisodes(episode.project_id);
    } catch (e) {
      const msg = String(e instanceof Error ? e.message : e);
      // 用户自己点的取消：不是失败，别用常驻红色错误恐吓；片段与已完成产物都还在
      if (msg.includes("已取消")) {
        toast({ tone: "warn", text: "已取消本次合成（已生成的镜头片段保留，可再次合成）" });
        return;
      }
      setErr(msg);
      // 合成失败必须常驻：成片没产出还会一直占着按钮，5 秒消失后用户只看到按钮恢复
      toastSticky({
        tone: "err",
        text: `合成失败：${msg}`,
        action: { label: "去场务", onClick: () => gotoWorkspace("jobs") },
      });
    } finally {
      setBusy(false);
    }
  }, [episode?.id, busy, setBusy, setErr, setResult, load, active, opts, reloadEpisodes]);

  /** 合成中取消：后端把这条 compose 任务落「已取消」，跑批在阶段边界收手，已烧好的片段保留 */
  const cancelCompose = useCallback(async () => {
    if (!episode || !busy) return;
    try {
      const r = await api.composeCancel(episode.id);
      toast({
        tone: "warn",
        text: r.already ? "这条合成已经取消过了" : "已请求取消，当前阶段收尾后停止（已生成的片段保留）",
      });
    } catch (e) {
      const msg = String(e instanceof Error ? e.message : e);
      toastSticky({ tone: "err", text: `取消失败：${msg}` });
    }
  }, [episode?.id, busy]);

  return { updateShotField, commitDraft, resetTimeline, runCompose, cancelCompose };
}