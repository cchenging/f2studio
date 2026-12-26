/**
 * G-15 环境体检卡（设置 → 关于）：展示共享体检结果，支持重新体检。
 * 结论 / 修复动作全部来自 lib/envcheck.ts，卡片只负责渲染。
 */
import { useEffect } from "react";
import { Loader2, RefreshCw, ShieldCheck } from "lucide-react";
import { Badge, Button, Card } from "../ui";
import { cn } from "../../lib/utils";
import { envLevelWord, type EnvItem, type EnvLevel } from "../../lib/envcheck";
import { runEnvCheck } from "../../lib/envcheckRuntime";
import { useEnvCheck } from "./useEnvCheck";

function toneOf(level: EnvLevel): "ok" | "warn" | "err" | "neutral" {
  if (level === "ok") return "ok";
  if (level === "warn") return "warn";
  if (level === "fail") return "err";
  return "neutral";
}

function dotOf(level: EnvLevel): string {
  if (level === "ok") return "bg-[var(--color-signal-ok)]";
  if (level === "warn") return "bg-amber-400";
  if (level === "fail") return "bg-red-400";
  return "bg-ink-500";
}

function ItemRow({ it }: { it: EnvItem }) {
  return (
    <div className="flex items-start gap-2 px-2.5 py-2" data-env-item={it.key} data-env-level={it.level}>
      <span className={cn("mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full", dotOf(it.level))} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-body text-ink-200">{it.title}</span>
          <Badge tone={toneOf(it.level)}>{envLevelWord(it.level)}</Badge>
          <span className="text-micro text-ink-400">{it.verdict}</span>
        </div>
        {it.detail ? (
          <div className="mt-0.5 break-words text-micro leading-4 text-ink-500">{it.detail}</div>
        ) : null}
        {it.fix ? (
          <div className="mt-0.5 break-words text-micro leading-4 text-amber-300/90">怎么修：{it.fix}</div>
        ) : null}
      </div>
    </div>
  );
}

export function EnvCheckCard() {
  const st = useEnvCheck();

  // 打开设置页时刷新一次（与启动时在途请求会复用同一次）
  useEffect(() => {
    void runEnvCheck();
  }, []);

  const report = st.report;
  const badgeTone = !report
    ? "neutral"
    : report.level === "ok"
      ? "ok"
      : report.level === "fail"
        ? "err"
        : report.level === "warn"
          ? "warn"
          : "neutral";

  return (
    <Card className="space-y-2 rounded-card p-5">
      <div className="flex flex-wrap items-center gap-2">
        <ShieldCheck size={18} strokeWidth={1.5} className="text-ink-400" />
        <span className="text-body font-medium text-ink-200">环境体检</span>
        {report ? <Badge tone={badgeTone}>{report.short}</Badge> : null}
        <span className="text-micro text-ink-500">检查合成组件、磁盘空间与工程数据库完整性（只读，不改动数据）</span>
        <span className="ml-auto">
          <Button size="sm" variant="outline" disabled={st.loading} onClick={() => void runEnvCheck()}>
            {st.loading ? (
              <Loader2 size={13} className="animate-spin" />
            ) : (
              <RefreshCw size={13} strokeWidth={1.5} />
            )}
            {st.loading ? "体检中…" : "重新体检"}
          </Button>
        </span>
      </div>

      {report && report.items.length > 0 ? (
        <div className="divide-y divide-ink-800/60 rounded-ctl border border-ink-800/70 bg-ink-950/30">
          {report.items.map((it) => (
            <ItemRow key={it.key} it={it} />
          ))}
        </div>
      ) : report ? (
        <p className="text-micro text-ink-500">{report.short}</p>
      ) : null}

      {st.error ? (
        <div className="rounded-ctl border border-red-500/30 bg-red-500/5 px-2 py-1.5 text-micro leading-4 text-red-400">
          体检未完成：{st.error}
        </div>
      ) : null}

      {report && report.items.length > 0 && !report.ok ? (
        <p className="text-micro leading-4 text-ink-500">
          体检只读执行，不会改动工程数据；{report.level === "fail" ? "标为「失败」的项会直接阻断出片或损坏数据，请先处理。" : "标为「待确认」的项在占用解除后重新体检即可。"}
        </p>
      ) : null}
    </Card>
  );
}
