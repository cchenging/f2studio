/**
 * NF-10 失败样本保留（PRD 7.4，最小可用版）：
 * - 把失败任务的**提示词 + 原始报文 + 原请求参数**归档到本地清单（落盘前脱敏，不含明文密钥）；
 * - 每条样本可**用原参数一键重试**（调已有的 task_retry，按 job.request_json 重放）；
 * - 删除样本只删清单条目，不碰 job 表与原始文件。
 * 纯本地：不调外部模型、不新增依赖。挂载在设置·存储与工程页。
 */
import { useCallback, useEffect, useState } from "react";
import { Archive, Loader2, RefreshCw, Trash2 } from "lucide-react";
import { Button, Card } from "../../../components/ui";
import { api, isTauri } from "../../../lib/api";
import {
  archiveMessage,
  canRetrySample,
  containsSecretShape,
  promptPreview,
  sampleError,
  sampleHeadline,
  sampleSummary,
  type FailedSample,
} from "../../../lib/failedSample";
import { FoldNote } from "../FoldNote";

export function FailedSampleCard() {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [samples, setSamples] = useState<FailedSample[]>([]);
  const [total, setTotal] = useState(0);
  const [updatedAt, setUpdatedAt] = useState("");
  const [openId, setOpenId] = useState("");

  const reload = useCallback(async () => {
    try {
      const r = await api.failedSampleList();
      setSamples((r.samples ?? []) as FailedSample[]);
      setTotal(Number(r.total) || 0);
      setUpdatedAt(String(r.updated_at ?? ""));
    } catch (e) {
      setErr(`读取失败样本清单失败：${String(e instanceof Error ? e.message : e)}`);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  /** 一键归档当前全部失败任务（脱敏后落盘） */
  const doArchive = async () => {
    setBusy(true);
    setErr("");
    setMsg("");
    try {
      const r = await api.failedSampleArchive();
      setMsg(archiveMessage(r));
      await reload();
    } catch (e) {
      setErr(`归档失败：${String(e instanceof Error ? e.message : e)}`);
    } finally {
      setBusy(false);
    }
  };

  /** 用原参数一键重试：走已有的 task_retry（它按 request_json 重放原请求） */
  const doRetry = async (s: FailedSample) => {
    if (!canRetrySample(s)) {
      setErr("这条样本没有可重放的请求快照，无法一键重试");
      return;
    }
    setBusy(true);
    setErr("");
    setMsg("");
    try {
      await api.taskRetry(s.job_id);
      setMsg(`已按原参数重试：${s.job_id}`);
    } catch (e) {
      setErr(`重试失败：${String(e instanceof Error ? e.message : e)}`);
    } finally {
      setBusy(false);
    }
  };

  /** 删除一条样本（只删清单条目） */
  const doDelete = async (s: FailedSample) => {
    setBusy(true);
    setErr("");
    setMsg("");
    try {
      const r = await api.failedSampleDelete(s.job_id);
      setMsg(r.removed > 0 ? `已从清单移除样本 ${s.job_id}` : "该样本不在清单中");
      await reload();
    } catch (e) {
      setErr(`删除失败：${String(e instanceof Error ? e.message : e)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="space-y-2 rounded-card p-5">
      <div className="flex h-10 flex-wrap items-center gap-2">
        <span className="text-body font-medium text-ink-200">失败样本保留</span>
        <Button
          size="sm"
          variant="outline"
          disabled={busy || !isTauri()}
          title={isTauri() ? "把当前失败任务的提示词与原始报文脱敏归档到本地清单" : "浏览器预览模式不可用"}
          onClick={() => void doArchive()}
        >
          {busy ? <Loader2 size={12} /> : <Archive size={12} strokeWidth={1.5} />} 归档失败样本
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          title="重新读取本地失败样本清单"
          onClick={() => void reload()}
        >
          <RefreshCw size={12} strokeWidth={1.5} /> 刷新
        </Button>
        <span className="text-micro text-ink-500">{sampleSummary(total, updatedAt)}</span>
        {msg ? <span className="text-micro text-ink-400">{msg}</span> : null}
      </div>

      {err ? <p className="text-body leading-5 text-red-400">{err}</p> : null}

      {samples.length === 0 ? (
        <p className="text-micro text-ink-500">还没有归档的失败样本。任务失败后点「归档失败样本」，提示词与原始报文会脱敏后存到本地清单。</p>
      ) : (
        <div className="space-y-1.5">
          {samples.map((s) => {
            const open = openId === s.job_id;
            const risky = containsSecretShape(s.request_json) || containsSecretShape(s.error_detail);
            return (
              <div key={s.job_id} className="rounded-ctl bg-ink-900/60 p-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-micro font-medium text-ink-200">{sampleHeadline(s)}</span>
                  <span className="text-micro text-ink-500">{s.job_id}</span>
                  <span className="ml-auto flex items-center gap-1">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy || !canRetrySample(s)}
                      title={canRetrySample(s) ? "用原参数按 job.request_json 重放这条请求" : "无请求快照，无法重放"}
                      onClick={() => void doRetry(s)}
                    >
                      重试原参数
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      title="从清单移除这条样本（不删 job 行）"
                      onClick={() => void doDelete(s)}
                    >
                      <Trash2 size={12} strokeWidth={1.5} />
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      title="展开 / 收起提示词与原始报文"
                      onClick={() => setOpenId(open ? "" : s.job_id)}
                    >
                      {open ? "收起" : "详情"}
                    </Button>
                  </span>
                </div>
                <div className="mt-1 text-micro text-ink-400">{promptPreview(s)}</div>
                <div className="text-micro text-ink-500">{sampleError(s)}</div>
                {risky ? (
                  <div className="text-micro text-[var(--color-signal-warn)]">注意：样本中检测到疑似明文密钥形态，请勿外发该清单</div>
                ) : null}
                {open ? (
                  <div className="mt-1 space-y-1 rounded-ctl bg-ink-950/40 p-2 text-micro text-ink-400">
                    <div>
                      <span className="text-ink-300">提示词：</span>
                      {s.prompt || "（无）"}
                    </div>
                    <div>
                      <span className="text-ink-300">请求参数：</span>
                      <span className="break-all font-mono">{s.request_json || "（无）"}</span>
                    </div>
                    <div>
                      <span className="text-ink-300">错误详情：</span>
                      <span className="break-all">{s.error_detail || "（无）"}</span>
                    </div>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}

      <FoldNote text="失败样本：把失败/需人工/取消任务的提示词、错误详情与请求参数（job.request_json）脱敏后存到本地清单（数据目录 assets/failed_samples.json）。脱敏先洗 URL 与长 token，再按常见密钥字段（Authorization / api_key / sk- / token / secret / password）逐行掩码，不落明文密钥；清单与 job 表互不影响，删样本只删清单条目。「重试原参数」调用已有的任务重试命令，按请求快照原样重放，不重新拼参数。" />
    </Card>
  );
}
