/**
 * NF-04 一键返工包（PRD 7.4，最小可用版）：
 * - 从审片反馈（review_feedback，仅 rejected 且未软删）按镜头聚合成返工任务包；
 * - 展示每镜的返工类型（重出图 / 重出视频）、审片意见与时间码；
 * - **提交前必须过成本护栏确认**：先看护栏预估，再勾选确认（ack_guard=true）才能提交；
 * - 一次性提交后逐镜写入 queued 任务（同镜已有未完成任务自动跳过，不重复计费）；
 * - 纯本地编排，不调外部模型、不新增依赖。
 */
import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { api } from "../../../lib/api";
import { Button, Card } from "../../../components/ui";
import {
  allNotes,
  canSubmit,
  guardBlocked,
  guardMessage,
  itemLabel,
  packSummary,
  submitMessage,
  type ReworkItem,
  type ReworkPack,
  type ReworkSubmitResult,
} from "../../../lib/reworkPack";

export interface ReworkPackCardProps {
  projectId: string;
  episodeId: string;
}

export function ReworkPackCard({ projectId, episodeId }: ReworkPackCardProps) {
  const [pack, setPack] = useState<ReworkPack | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [ack, setAck] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitErr, setSubmitErr] = useState("");
  const [result, setResult] = useState<ReworkSubmitResult | null>(null);

  const load = useCallback(async () => {
    if (!episodeId) return;
    setBusy(true);
    setErr("");
    setSubmitErr("");
    setResult(null);
    setAck(false);
    try {
      const r = await api.reworkPackBuild(episodeId);
      setPack(r);
    } catch (e) {
      setErr(`读取返工包失败：${String(e instanceof Error ? e.message : e)}`);
    } finally {
      setBusy(false);
    }
  }, [episodeId]);

  useEffect(() => {
    void load();
  }, [load]);

  const items: ReworkItem[] = pack?.items ?? [];
  const blocked = guardBlocked(pack?.guard);

  const submit = async () => {
    if (!pack || !episodeId || submitting) return;
    // 先走既有成本护栏命令确认（与后端 rework_pack_submit 内的二次判定同口径）
    if (!projectId) {
      setSubmitErr("缺少项目 ID，无法做成本护栏确认");
      return;
    }
    setSubmitting(true);
    setSubmitErr("");
    setResult(null);
    try {
      const guard = await api.costGuardCheck({
        projectId,
        episodeId,
        amount: Number(pack.guard?.amount ?? 0) || 0,
      });
      if (guard && guard.allowed === false) {
        setSubmitErr(`成本护栏阻断：${guard.reason || "超出本集预算"}`);
        return;
      }
      const r = await api.reworkPackSubmit(episodeId, items, true);
      setResult(r);
      setAck(false);
    } catch (e) {
      setSubmitErr(`提交返工包失败：${String(e instanceof Error ? e.message : e)}`);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Card className="space-y-2 rounded-card p-5">
      <div className="flex h-10 flex-wrap items-center gap-2">
        <span className="text-body font-medium text-ink-200">一键返工包</span>
        <Button size="sm" variant="outline" disabled={busy || submitting} title="重新生成本集返工包" onClick={() => void load()}>
          <RefreshCw size={12} strokeWidth={1.5} /> 重新生成
        </Button>
        <span className="text-micro text-ink-500">{packSummary(pack)}</span>
        {err ? <span className="text-micro text-red-400">{err}</span> : null}
      </div>

      {items.length === 0 ? (
        <p className="text-micro text-ink-500">
          本集没有待返工的审片反馈（只收「驳回」状态的反馈；通过 / 待定的不进入返工包）。
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-micro">
            <thead>
              <tr className="text-left text-ink-500">
                <th className="w-36 px-2 py-1 font-normal">镜头</th>
                <th className="w-20 px-2 py-1 font-normal">重出类型</th>
                <th className="px-2 py-1 font-normal">审片意见</th>
                <th className="w-24 px-2 py-1 font-normal">时间码</th>
                <th className="w-14 px-2 py-1 font-normal">反馈数</th>
              </tr>
            </thead>
            <tbody>
              {items.map((it) => (
                <tr key={it.shot_id} className="border-t border-ink-800">
                  <td className="px-2 py-1 text-ink-200">{it.shot_no ? `镜 ${it.shot_no}` : it.shot_id}</td>
                  <td className="px-2 py-1 text-ink-300">{itemLabel(it).split("·").pop()?.trim() ?? ""}</td>
                  <td className="px-2 py-1 text-ink-300">{it.note || "（无备注）"}</td>
                  <td className="px-2 py-1 text-ink-500">{(it.timecodes ?? []).join(" / ") || "—"}</td>
                  <td className="px-2 py-1 text-ink-500">{Number(it.feedback_count ?? 0) || 0}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {pack ? (
        <div
          className={
            blocked
              ? "flex items-start gap-2 rounded bg-ink-950/40 px-2 py-1.5 text-micro text-[var(--color-signal-err)]"
              : "flex items-start gap-2 rounded bg-ink-950/40 px-2 py-1.5 text-micro text-ink-300"
          }
        >
          <AlertTriangle size={12} className="mt-0.5 shrink-0" />
          <div className="min-w-0 flex-1">
            <div>成本护栏：{guardMessage(pack.guard)}</div>
            {blocked ? <div>已阻断：超出本集预算，请调高预算或减少返工镜后再提交。</div> : null}
          </div>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1.5 text-micro text-ink-400">
          <input
            type="checkbox"
            checked={ack}
            disabled={blocked || submitting || items.length === 0}
            onChange={(e) => setAck(e.target.checked)}
          />
          确认成本护栏（预估 ¥{Number(pack?.guard?.amount ?? 0).toFixed(2)}），确认一次性提交重出
        </label>
        <Button
          size="sm"
          variant="outline"
          disabled={!ack || blocked || submitting || !canSubmit(pack)}
          title={blocked ? "已被成本护栏阻断" : ack ? "一次性提交返工包" : "请先勾选成本护栏确认"}
          onClick={() => void submit()}
        >
          {submitting ? "提交中…" : "确认并提交"}
        </Button>
      </div>

      {submitErr ? <p className="text-micro text-red-400">{submitErr}</p> : null}
      {result ? (
        <div className="rounded bg-ink-950/40 px-2 py-1.5 text-micro text-ink-300">
          <div>{submitMessage(result)}</div>
          {(result.skipped_items ?? []).length > 0 ? (
            <div className="text-ink-500">
              已跳过：{(result.skipped_items ?? []).map((s) => `${s.shot_no || s.shot_id}（${s.reason}）`).join("；")}
            </div>
          ) : null}
        </div>
      ) : null}

      {allNotes(items).length > 0 ? (
        <p className="text-micro text-ink-500">
          说明：按镜头聚合后一次性提交，同镜重复反馈合并为一条意见串；每镜对应一个 queued 任务，后续由既有任务队列按通道出图 / 生视频。
        </p>
      ) : null}
    </Card>
  );
}
