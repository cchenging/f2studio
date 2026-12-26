/**
 * NF-12 新手三分钟样片入口（首页）：
 * - 「载入示例项目」：纯本地种子建一个全新项目（1 集 3 镜 / 2 角色 / 1 场景），
 *   载入后直接选中并落到「剧本创作」，流程条下出现四步跟点（写剧本 → 定人物 → 拆镜头 → 出片）；
 * - 「载入样片」：额外带字幕逐句轴（人工轴），可直接去「合成出片」；
 * - 不覆盖既有项目：每次载入都是全新 id，标题重名自动加「副本」后缀。
 */
import { useCallback, useEffect, useState } from "react";
import { Check, Clapperboard, Loader2, Play } from "lucide-react";
import { api } from "../../lib/api";
import { useApp } from "../../store";
import {
  DEMO_STEPS,
  demoInfoLine,
  nextStepWorkspace,
  seedSummary,
  seedToastText,
  type DemoInfo,
  type DemoSeedResult,
} from "../../lib/demoStarter";

function goWorkspace(ws: string) {
  window.dispatchEvent(new CustomEvent("f2-goto", { detail: ws }));
}

export function DemoStarterCard({
  onSeeded,
}: {
  /** 载入成功：把结果交给外壳，记进当前会话（流程条会显示四步跟点） */
  onSeeded?: (r: DemoSeedResult) => void;
}) {
  const { reloadProjects, setProjectId } = useApp();
  const [info, setInfo] = useState<DemoInfo | null>(null);
  const [busy, setBusy] = useState<"seed" | "axis" | "">("");
  const [result, setResult] = useState<DemoSeedResult | null>(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    let alive = true;
    void api
      .demoProjectInfo()
      .then((r) => {
        if (alive) setInfo(r);
      })
      .catch(() => {
        /* 读不到说明只影响按钮文案，不挡入口 */
      });
    return () => {
      alive = false;
    };
  }, []);

  const load = useCallback(
    async (withAxis: boolean) => {
      if (busy) return;
      setBusy(withAxis ? "axis" : "seed");
      setErr("");
      try {
        const r = await api.demoProjectSeed(withAxis);
        if (!r || !r.ok) {
          setErr("载入示例项目失败：后端没有返回有效结果");
          return;
        }
        setResult(r);
        await reloadProjects();
        setProjectId(String(r.project_id));
        onSeeded?.(r);
        goWorkspace("writing");
      } catch (e) {
        setErr(`载入示例项目失败：${String(e instanceof Error ? e.message : e)}`);
      } finally {
        setBusy("");
      }
    },
    [busy, reloadProjects, setProjectId, onSeeded],
  );

  return (
    <section className="mb-3 rounded-card bg-ink-900/70 px-4 py-3">
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex items-center gap-2 text-body font-medium text-ink-100">
          <Clapperboard size={16} strokeWidth={1.5} />
          新手三分钟样片
        </span>
        <span className="min-w-0 flex-1 truncate text-micro text-ink-500" title={demoInfoLine(info)}>
          {demoInfoLine(info)}
        </span>
        <button
          type="button"
          disabled={Boolean(busy)}
          onClick={() => void load(false)}
          title="建一个全新示例项目（1 集 3 镜）：不覆盖既有项目，可重复载入"
          className="f2-focus inline-flex h-7 items-center gap-1 rounded-ctl bg-ink-800 px-2.5 text-note text-ink-100 transition-colors hover:bg-ink-700 disabled:opacity-50"
        >
          {busy === "seed" ? <Loader2 size={12} className="animate-spin" /> : <Play size={12} strokeWidth={1.5} />}
          载入示例项目
        </button>
        <button
          type="button"
          disabled={Boolean(busy)}
          onClick={() => void load(true)}
          title="同「载入示例项目」，并顺手备好字幕逐句轴，可直接去合成出片"
          className="f2-focus inline-flex h-7 items-center gap-1 rounded-ctl px-2.5 text-note text-ink-400 transition-colors hover:bg-white/[0.06] hover:text-ink-200 disabled:opacity-50"
        >
          {busy === "axis" ? <Loader2 size={12} className="animate-spin" /> : null}
          一键载入样片
        </button>
      </div>

      {err ? <div className="mt-2 text-micro text-[var(--color-signal-err)]">{err}</div> : null}

      {result ? (
        <div className="mt-2 space-y-2 border-t border-ink-800 pt-2">
          <div className="text-micro text-ink-400">{seedSummary(result)}（{seedToastText(result)}）</div>
          <div className="flex flex-wrap items-center gap-2">
            {DEMO_STEPS.map((s, i) => (
              <button
                key={s.step}
                type="button"
                title={s.hint}
                onClick={() => goWorkspace(nextStepWorkspace(s.step))}
                className="f2-focus inline-flex items-center gap-1 rounded-tag bg-ink-850 px-2 py-1 text-micro text-ink-300 transition-colors hover:bg-ink-800 hover:text-ink-100"
              >
                <span className="font-mono text-ink-500">{i + 1}</span>
                {s.label}
                <Check size={11} strokeWidth={2} className="text-ink-600" />
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </section>
  );
}
