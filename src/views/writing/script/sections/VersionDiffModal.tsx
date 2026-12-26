/**
 * NF-11 版本对比视图（PRD 7.4，最小可用版）：
 * - 剧本对比：任选两个 `script_version` 并排 diff（行级高亮），改动行挂到镜头号高亮；
 * - 分镜对比：版本快照 vs「当前分镜」/ 两个版本，镜头级 added/changed/removed 高亮；
 * - 纯本地比对（后端 `version_diff_*` 命令），不调外部模型、不新增依赖。
 * 从「历史版本」抽屉点「版本对比」打开。
 */
import type * as React from "react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { Badge, Button, EmptyState, Modal } from "../../../../components/ui";
import { api } from "../../../../lib/api";
import { fmtVersionTime, VERSION_SOURCE_LABEL } from "../../../../lib/writing/shared";
import {
  LINE_STATUS_LABEL,
  SHOT_STATUS_LABEL,
  changedShotIndexes,
  diffSummary,
  hasChanges,
  pairLabel,
  shotSummary,
  statusColor,
  type DiffStats,
  type LineDiffRow,
  type ShotDiffResult,
  type ShotDiffRow,
  type VersionBrief,
} from "../../../../lib/versionDiff";

type DiffMode = "script" | "shots";

const LINE_BG: Record<string, string> = {
  added: "color-mix(in srgb, var(--color-signal-ok) 16%, transparent)",
  removed: "color-mix(in srgb, var(--color-signal-err) 16%, transparent)",
  same: "transparent",
};

export interface VersionDiffModalProps {
  open: boolean;
  onClose: () => void;
  episodeId: string;
  /** 历史版本抽屉里已加载的版本（做初选，不用再拉一遍） */
  versions?: VersionBrief[];
}

export function VersionDiffModal({ open, onClose, episodeId, versions }: VersionDiffModalProps) {
  const [mode, setMode] = useState<DiffMode>("script");
  const [cands, setCands] = useState<VersionBrief[]>(versions ?? []);
  const [aId, setAId] = useState("current");
  const [bId, setBId] = useState("current");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [result, setResult] = useState<ShotDiffResult | null>(null);

  // 候选版本：只列本集（避免跨集比较）
  const loadCands = useCallback(async () => {
    if (!episodeId) return;
    try {
      const r = await api.versionDiffCandidates(episodeId);
      if (Array.isArray(r?.items) && r.items.length > 0) setCands(r.items);
    } catch {
      // 版本列表读取失败时，沿用抽屉里已加载的那批
    }
  }, [episodeId]);

  useEffect(() => {
    if (!open) return;
    void loadCands();
  }, [open, loadCands]);

  // 初选：每次打开 / 切换模式时重置一次，之后由用户自己选（不能跟着 cands 变，否则会把用户的选择冲掉）
  useEffect(() => {
    if (!open) return;
    const ids = cands.map((v) => String(v.id));
    if (mode === "script") {
      setAId(ids[1] ?? ids[0] ?? "");
      setBId(ids[0] ?? "");
    } else {
      setAId("current");
      setBId(ids[0] ?? "current");
    }
    setResult(null);
    setErr("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, mode]);

  const load = useCallback(async () => {
    if (!episodeId) return;
    if (mode === "script") {
      if (!aId || !bId || aId === "current" || bId === "current") return;
    } else if (!aId || !bId) {
      return;
    }
    setBusy(true);
    setErr("");
    try {
      const r =
        mode === "script"
          ? await api.versionDiffScript(aId, bId)
          : await api.versionDiffShots(episodeId, aId, bId);
      setResult(r);
    } catch (e) {
      setErr(`对比失败：${String(e instanceof Error ? e.message : e)}`);
      setResult(null);
    } finally {
      setBusy(false);
    }
  }, [episodeId, mode, aId, bId]);

  useEffect(() => {
    if (!open) return;
    void load();
  }, [open, load]);

  const rows = useMemo<LineDiffRow[]>(() => result?.script_diff?.rows ?? [], [result]);
  const shots = useMemo<ShotDiffRow[]>(() => result?.shots ?? result?.shot_diff?.shots ?? [], [result]);
  const stats: DiffStats | undefined =
    mode === "script" ? result?.script_diff?.stats : result?.shot_diff?.stats ?? undefined;
  const changed = useMemo(() => changedShotIndexes({ shots }), [shots]);

  const sideOptions = (
    <>
      {mode === "shots" ? <option value="current">当前分镜</option> : null}
      {cands.map((v) => (
        <option key={String(v.id)} value={String(v.id)}>
          {fmtVersionTime(String(v.created_at))} · {VERSION_SOURCE_LABEL[String(v.source ?? "")] ?? String(v.source ?? "版本")}
          {v.title ? ` · ${String(v.title)}` : ""}
        </option>
      ))}
    </>
  );

  return (
    <Modal
      open={open}
      size="xl"
      title="版本对比"
      onClose={onClose}
      footer={
        <Button variant="ghost" onClick={onClose}>
          关闭
        </Button>
      }
    >
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant={mode === "script" ? "outline" : "ghost"}
          onClick={() => setMode("script")}
          title="任选两个历史版本，并排比对剧本正文（行级高亮 + 镜头级高亮）"
        >
          剧本对比
        </Button>
        <Button
          size="sm"
          variant={mode === "shots" ? "outline" : "ghost"}
          onClick={() => setMode("shots")}
          title="按镜头比对两版：镜头级 added / changed / removed 高亮"
        >
          分镜对比
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} title="重新比对" onClick={() => void load()}>
          {busy ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} strokeWidth={1.5} />}
          重新比对
        </Button>
        {err ? <span className="text-micro text-[var(--color-signal-err)]">{err}</span> : null}
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label className="flex items-center gap-2 text-micro text-ink-400">
          <span className="w-10 shrink-0">版本 A</span>
          <select
            className="min-w-0 flex-1 rounded-tag border border-ink-700 bg-ink-800 px-2 py-1 text-micro text-ink-100"
            value={aId}
            onChange={(e) => setAId(e.target.value)}
          >
            {!aId ? <option value="">（请选择）</option> : null}
            {sideOptions}
          </select>
        </label>
        <label className="flex items-center gap-2 text-micro text-ink-400">
          <span className="w-10 shrink-0">版本 B</span>
          <select
            className="min-w-0 flex-1 rounded-tag border border-ink-700 bg-ink-800 px-2 py-1 text-micro text-ink-100"
            value={bId}
            onChange={(e) => setBId(e.target.value)}
          >
            {!bId ? <option value="">（请选择）</option> : null}
            {sideOptions}
          </select>
        </label>
      </div>

      {result ? (
        <div className="flex flex-wrap items-center gap-2 text-micro text-ink-400">
          <span className="truncate">{pairLabel(result.a, result.b)}</span>
          <Badge tone={hasChanges(stats) ? "warn" : "ok"}>
            {mode === "script" ? diffSummary(stats) : shotSummary(stats)}
          </Badge>
          {changesLine(shots, changed)}
        </div>
      ) : null}

      {mode === "script" ? (
        rows.length > 0 ? (
          <div className="overflow-auto rounded-md border border-ink-800">
            <div className="grid min-w-[640px] grid-cols-2 text-micro">
              <div className="border-r border-ink-800 bg-ink-850 px-2 py-1 text-ink-500">版本 A（旧）</div>
              <div className="bg-ink-850 px-2 py-1 text-ink-500">版本 B（新）</div>
              {rows.map((r, i) => (
                <ScriptLineRow key={i} row={r} />
              ))}
            </div>
          </div>
        ) : (
          <EmptyState title="暂无可比对内容" desc="请选择两个不同版本后点「重新比对」。" />
        )
      ) : shots.length > 0 ? (
        <div className="overflow-auto rounded-md border border-ink-800">
          <div className="grid min-w-[640px] grid-cols-2 text-micro">
            <div className="border-r border-ink-800 bg-ink-850 px-2 py-1 text-ink-500">版本 A（旧）</div>
            <div className="bg-ink-850 px-2 py-1 text-ink-500">版本 B（新）</div>
            {shots.map((r, i) => (
              <ShotRow key={i} row={r} />
            ))}
          </div>
        </div>
      ) : (
        <EmptyState title="暂无可比对镜头" desc="请选择两个版本（含「当前分镜」）后点「重新比对」。" />
      )}

      <p className="text-micro text-ink-500">
        口径：复用 script_version 快照（outline + script），行级 LCS diff + 镜头级比对；纯本地只读，不调外部模型、不改库。
      </p>
    </Modal>
  );
}

function changesLine(shots: ShotDiffRow[], changed: number[]): React.ReactNode {
  if (shots.length === 0 || changed.length === 0) return null;
  return (
    <span className="flex flex-wrap items-center gap-1 text-micro text-ink-500">
      镜头改动：
      {changed.map((n) => (
        <span key={n} className="rounded bg-ink-900 px-1.5 py-0.5 font-mono text-micro text-ink-300">
          镜{n}
        </span>
      ))}
    </span>
  );
}

/** 剧本 diff 一行：左 A（旧）右 B（新）；added 只亮右、removed 只亮左 */
function ScriptLineRow({ row }: { row: LineDiffRow }) {
  const op = row.op;
  const bg = LINE_BG[op] ?? "transparent";
  const shot = typeof row.shot_index === "number" && row.shot_index > 0 ? row.shot_index : null;
  return (
    <>
      <div
        className="border-r border-t border-ink-800 px-2 py-0.5 align-top"
        style={{
          background: op === "added" ? "transparent" : bg,
          color: op === "added" ? "var(--color-ink-500)" : "var(--color-ink-200)",
        }}
      >
        {shot ? <span className="mr-1 rounded bg-ink-900 px-1 font-mono text-micro text-ink-500">镜{shot}</span> : null}
        {op === "added" ? "—" : row.text}
      </div>
      <div
        className="border-t border-ink-800 px-2 py-0.5 align-top"
        style={{
          background: op === "removed" ? "transparent" : bg,
          color: op === "removed" ? "var(--color-ink-500)" : "var(--color-ink-200)",
        }}
      >
        {shot ? <span className="mr-1 rounded bg-ink-900 px-1 font-mono text-micro text-ink-500">镜{shot}</span> : null}
        {op === "removed" ? "—" : row.text}
      </div>
    </>
  );
}

/** 镜头 diff 一行：左 A 右 B，状态用语义色标 */
function ShotRow({ row }: { row: ShotDiffRow }) {
  const color = statusColor(row.status);
  const a = row.a;
  const b = row.b;
  return (
    <>
      <div
        className="flex items-start gap-1.5 border-r border-t border-ink-800 px-2 py-1 text-micro"
        style={{ color: a ? "var(--color-ink-200)" : "var(--color-ink-500)" }}
      >
        <span className="mt-0.5 shrink-0 font-mono" style={{ color }}>
          {a ? `镜${a.index}` : "—"}
        </span>
        <span className="min-w-0 flex-1 break-words">{a ? a.text : "（本版无此镜）"}</span>
      </div>
      <div
        className="flex items-start gap-1.5 border-t border-ink-800 px-2 py-1 text-micro"
        style={{ color: b ? "var(--color-ink-200)" : "var(--color-ink-500)" }}
      >
        <span className="mt-0.5 shrink-0 font-mono" style={{ color }}>
          {b ? `镜${b.index}` : "—"}
        </span>
        <span className="min-w-0 flex-1 break-words">{b ? b.text : "（本版无此镜）"}</span>
      </div>
      <div className="col-span-2 flex items-center gap-2 border-t border-ink-900 px-2 py-0.5 text-micro text-ink-500">
        <span style={{ color }}>{SHOT_STATUS_LABEL[row.status] ?? row.status}</span>
        {row.status === "changed" && a && b ? (
          <span className="truncate">改：{a.index === b.index ? `镜${a.index}` : `镜${a.index} → 镜${b.index}`}</span>
        ) : null}
      </div>
    </>
  );
}
