/**
 * 分镜页「更多工具」里的**一键成片**（只做 UI，编排在 lib/oneTake.ts）。
 *
 * 交互：点按钮 → 内联确认卡（拆几镜 / 回填几条 / 出图 N / 生视频 M / 预计花费 +
 * 「生图与生视频会产生费用，执行中可停止」）→ 确认后串行跑，每步一行进度；
 * 任一步失败即停并如实报原因与已完成数量。
 */
import { useMemo, useRef, useState } from "react";
import { ChevronDown, Film, Loader2 } from "lucide-react";
import { Button } from "../ui";
import { api, type Character, type Episode, type Project, type Shot } from "../../lib/api";
import { planOneTake, progressLine, runOneTake, type CastGuess, type CastGuessRow, type OneTakePlan, type OneTakeProgress, type OneTakeReworkItem } from "../../lib/oneTake";
import { yuan } from "../../lib/crew/cost";

export function OneTakeAction({
  episode,
  shots,
  isTauri,
  onReload,
}: {
  episode: Episode | null;
  shots: Shot[];
  isTauri: boolean;
  onReload: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [plan, setPlan] = useState<OneTakePlan | null>(null);
  const [planBusy, setPlanBusy] = useState(false);
  const [steps, setSteps] = useState<string[]>([]);
  /** G-11：步骤总数/已完成/百分比/ETA（由 runOneTake 按单位推上来） */
  const [progress, setProgress] = useState<OneTakeProgress | null>(null);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  /** G-27：我只要成片（零确认 + 事后集中待返工清单） */
  const [autoOnly, setAutoOnly] = useState(false);
  const [guardMsg, setGuardMsg] = useState("");
  const [rework, setRework] = useState<OneTakeReworkItem[]>([]);
  const [reworkText, setReworkText] = useState("");
  const stopRef = useRef(false);
  /** 清单确认阶段：模型判定结果 + 勾选状态 + 等待中的 Promise resolve */
  const [cast, setCast] = useState<CastGuess | null>(null);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [phase, setPhase] = useState<"idle" | "running" | "cast">("idle");
  const resolveRef = useRef<((rows: CastGuessRow[] | null) => void) | null>(null);
  const ctxRef = useRef<{ characters: Character[]; project: Partial<Project> | null }>({
    characters: [],
    project: null,
  });

  const openCard = async () => {
    if (!episode) return;
    setOpen(true);
    setPlanBusy(true);
    setResult(null);
    setSteps([]);
    try {
      const [characters, projects] = await Promise.all([
        api.list<Character>("character", "project_id", String(episode.project_id ?? "")).catch(() => [] as Character[]),
        api.list<Project>("project").catch(() => [] as Project[]),
      ]);
      const project = projects.find((p) => String(p.id) === String(episode.project_id ?? "")) ?? null;
      ctxRef.current = { characters, project };
      setPlan(await planOneTake({ episode, project, shots, characters }));
    } catch {
      setPlan(null);
    } finally {
      setPlanBusy(false);
    }
  };

  const run = async () => {
    if (!episode || running) return;
    stopRef.current = false;
    setRunning(true);
    setSteps([]);
    setProgress(null);
    setResult(null);
    setRework([]);
    setReworkText("");
    setGuardMsg("");
    setPhase("running");
    const pid = String(episode.project_id ?? "");
    let guardBlocked = "";
    // 复用现有 cost 护栏：超单集预算时直接阻断串跑，不产生新费用
    if (plan && Number.isFinite(plan.cost) && (plan.cost ?? 0) > 0 && pid) {
      try {
        const guard = await api.costGuardCheck({ projectId: pid, episodeId: String(episode.id), amount: plan.cost ?? 0 });
        if (!guard.allowed) guardBlocked = guard.reason;
      } catch {
        // 护栏不可用时保持常规流程，不擅自放行：仅提示一次
        setGuardMsg("预算护栏暂时不可用，本次未做预算校验");
      }
    }
    if (guardBlocked) {
      setGuardMsg(`预算护栏阻断：${guardBlocked}`);
      setRunning(false);
      setPhase("idle");
      return;
    }
    const r = await runOneTake(
      { episode, project: ctxRef.current.project, shots, characters: ctxRef.current.characters },
      {
        onStep: (t) => setSteps((prev) => [...prev.slice(-6), t]),
        onProgress: (p) => setProgress(p),
        hint: plan
          ? {
              split: plan.needsSplit ? plan.estimatedShots : 0,
              rebind: plan.rebindCount,
              cast: plan.modelCastCount > 0,
              images: plan.imageCount,
              videos: plan.videoCount,
            }
          : undefined,
        reload: async () => {
          await onReload();
          return await api
            .list<Shot>("shot", "episode_id", String(episode.id))
            .then((rows) => rows.filter((s) => !String(s.deleted_at ?? "").trim()))
            .catch(() => [] as Shot[]);
        },
        stopped: () => stopRef.current,
        // 模型判定结果先出清单：用户点「确认写入并继续」才写库，点「跳过」返回 null
        ...(autoOnly
          ? {
              onRework: (item) => setRework((prev) => [...prev.slice(-49), item]),
            }
          : {
              confirmCast: (guess) =>
                new Promise<CastGuessRow[] | null>((resolve) => {
                  resolveRef.current = resolve;
                  setCast(guess);
                  setPicked(new Set(guess.rows.map((x) => x.indexNo)));
                  setPhase("cast");
                }),
            }),
      },
    );
    setCast(null);
    resolveRef.current = null;
    setPhase("idle");
    setRunning(false);
    // 失败/手动停止后冻结进度：保留已完成步数，但不再显示「预计还需」
    if (!r.ok) setProgress((p) => (p ? { ...p, halted: true } : p));
    setResult({ ok: r.ok, text: r.text });
    setRework(r.rework);
    // 零确认档收尾：把服务端按镜头状态汇总的待返工清单也取回来（镜头号 + 原因 + 建议动作）
    if (autoOnly) {
      try {
        const rep = await api.autoTakeReworkReport(String(episode.id));
        setReworkText(rep.text);
      } catch {
        setReworkText("");
      }
    }
    await onReload();
  };

  const blocked = useMemo(() => {
    if (!isTauri) return "浏览器预览模式无法调用出图 / 生视频通道，请在桌面版操作";
    if (!plan) return "";
    if (plan.needsScript) return "先去剧本生成并保存正文";
    return "";
  }, [isTauri, plan]);

  return (
    <div className="w-full">
      <Button
        size="sm"
        variant="outline"
        className="w-full justify-start gap-1"
        onClick={() => void openCard()}
        title="一键成片：自动分镜 → 回填角色关联 → 出图 → 生视频（每步都可停）"
      >
        <Film size={14} strokeWidth={1.5} /> 一键成片
        <ChevronDown size={14} strokeWidth={1.5} className="ml-auto opacity-60" />
      </Button>

      {open ? (
        <div className="mt-1 space-y-2 rounded-ctl border border-ink-800 bg-ink-950/60 p-2 text-micro leading-4">
          {planBusy ? <div className="text-ink-400">正在统计要拆几镜、要补几条关联…</div> : null}

          {!planBusy && plan ? (
            <div className="space-y-1 text-ink-300">
              <div>
                自动分镜：{plan.needsSplit ? `按正文拆镜（预计 ${plan.estimatedShots} 镜，拆完为准）` : `已有 ${shots.length} 镜，跳过`}
              </div>
              <div>回填关联：{plan.rebindCount} 条（只补空绑定，已有的不动）</div>
              <div>
                出图 <span className="font-mono tabular-nums text-ink-200">{plan.imageCount}</span> 镜 · 生视频{" "}
                <span className="font-mono tabular-nums text-ink-200">{plan.videoCount}</span> 镜
              </div>
              <div>
                预计花费：<span className="font-mono tabular-nums text-ink-200">{yuan(plan.cost)}</span>
              </div>
              {/* 逐路明细：单价 × 计费单位 × 预计调用次数；无刊例的那路写「未知」，不并进金额 */}
              {plan.costRows.length ? (
                <div className="space-y-0.5 text-ink-400">
                  {plan.costRows.map((row) => (
                    <div key={row.kind}>
                      {row.kind === "image" ? "出图" : row.kind === "video" ? "生视频" : row.kind}：
                      <span className="font-mono tabular-nums"> {row.unitPrice}</span> ×{" "}
                      <span className="font-mono tabular-nums">{row.calls}</span> 次 ={" "}
                      <span className={row.state === "unknown" ? "text-amber-300" : "font-mono tabular-nums text-ink-200"}>
                        {row.amount}
                      </span>
                    </div>
                  ))}
                </div>
              ) : null}
              {plan.modelCastCount > 0 ? (
                <div className="text-ink-400">
                  其中 <span className="font-mono tabular-nums text-ink-200">{plan.modelCastCount}</span> 镜描述里没有角色名：
                  将由模型判断出场角色（会产生少量文本费用，先出清单）
                </div>
              ) : null}
              {plan.charactersEmpty ? (
                <div className="text-amber-300">本集还没有角色表：回填关联会停在第 2 步，先去资产页建角色。</div>
              ) : null}
              <div className="text-ink-500">生图与生视频会产生费用，执行中可停止。</div>
            </div>
          ) : null}

          {blocked ? <div className="text-amber-300">{blocked}</div> : null}
          {guardMsg ? <div className="text-amber-300">{guardMsg}</div> : null}

          {/* G-27：零确认开关，按默认参数一次串跑到底，不中途弹确认 */}
          <label className="flex items-start gap-2 rounded-ctl border border-ink-800 bg-ink-900/50 px-2 py-1.5">
            <input
              type="checkbox"
              checked={autoOnly}
              disabled={running}
              onChange={(e) => setAutoOnly(e.target.checked)}
              className="mt-0.5 accent-[var(--color-ember-500)]"
            />
            <span className="min-w-0 flex-1 text-ink-200">
              我只要成片（零确认）
              <span className="ml-2 text-ink-500">
                按默认参数一次跑到底，中途不弹确认；跑完给「待返工清单」
              </span>
            </span>
          </label>

          {/* 清单确认阶段：模型判定的每一条都可取消勾选；未判定的单独标出 */}
          {phase === "cast" && cast ? (
            <div className="space-y-1 rounded-ctl border border-ink-800 bg-ink-900/60 p-2">
              <div className="flex flex-wrap items-center gap-2 text-ink-200">
                <span>模型判定清单</span>
                <span className="text-ink-500">
                  已产生进度：{steps.length ? steps[steps.length - 1] : "—"}
                </span>
              </div>
              <div className="text-ink-500">勾选的行会被写库；不勾选的行保持未绑定，之后可再回填。</div>

              <div className="max-h-[220px] space-y-1 overflow-y-auto">
                {cast.rows.map((row) => {
                  const on = picked.has(row.indexNo);
                  return (
                    <label key={row.indexNo} className="flex items-start gap-2 rounded bg-ink-950/50 px-1 py-1">
                      <input
                        type="checkbox"
                        checked={on}
                        onChange={() =>
                          setPicked((prev) => {
                            const next = new Set(prev);
                            if (next.has(row.indexNo)) next.delete(row.indexNo);
                            else next.add(row.indexNo);
                            return next;
                          })
                        }
                        className="mt-0.5 accent-[var(--color-ember-500)]"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="font-mono tabular-nums text-ink-300">镜 {row.indexNo}</span>
                        {row.desc ? <span className="ml-2 text-ink-500">{row.desc}</span> : null}
                        <span className="ml-2 text-ink-200">{row.names.join("、")}</span>
                        {row.why ? <span className="ml-2 text-ink-500">依据：{row.why}</span> : null}
                      </span>
                    </label>
                  );
                })}
                {cast.failed.map((no) => (
                  <div key={`miss-${no}`} className="flex items-start gap-2 rounded bg-amber-950/20 px-1 py-1">
                    <span className="mt-0.5 h-3 w-3 shrink-0 rounded-tag border border-ink-700" />
                    <span className="min-w-0 flex-1 text-amber-300">
                      <span className="font-mono tabular-nums">镜 {no}</span>
                      <span className="ml-2">未判定</span>
                      <span className="ml-2 text-amber-200/80">会保持未绑定，可稍后单独回填</span>
                    </span>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-1 pt-1">
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => {
                    const rows = cast.rows.filter((r) => picked.has(r.indexNo));
                    resolveRef.current?.(rows);
                    resolveRef.current = null;
                    setCast(null);
                    setPhase("running");
                  }}
                >
                  确认写入并继续
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    resolveRef.current?.(null);
                    resolveRef.current = null;
                    setCast(null);
                    setPhase("running");
                  }}
                >
                  跳过，直接出图
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="ml-auto"
                  onClick={() => {
                    stopRef.current = true;
                    resolveRef.current?.(null);
                    resolveRef.current = null;
                    setCast(null);
                    setPhase("running");
                  }}
                >
                  停止
                </Button>
              </div>
            </div>
          ) : null}

          {progress ? (
            <div className="space-y-1" title="总步数 = 拆镜 + 回填 + 模型判定 + 出图 + 生视频；预计耗时按真实历史样本标定的每步权重估算">
              <div className="h-1.5 overflow-hidden rounded-full bg-ink-800">
                <div
                  className="h-full rounded-full bg-[var(--color-ember-500)] transition-[width] duration-300"
                  style={{ width: `${progress.percent ?? 0}%` }}
                />
              </div>
              <div className="flex items-center justify-between gap-2 text-ink-400">
                <span className="min-w-0 truncate">{progress.label}</span>
                <span className="shrink-0 font-mono tabular-nums text-ink-300">{progressLine(progress)}</span>
              </div>
            </div>
          ) : null}

          {steps.length ? (
            <div className="space-y-0.5 font-mono tabular-nums text-ink-400">
              {steps.map((s, i) => (
                <div key={`${i}-${s}`}>{s}</div>
              ))}
            </div>
          ) : null}

          {result ? (
            <div className={result.ok ? "text-emerald-400/90" : "text-red-400"}>{result.text}</div>
          ) : null}

          {autoOnly && (rework.length || reworkText) ? (
            <div className="space-y-1 rounded-ctl border border-amber-800/40 bg-amber-950/20 p-2 text-ink-300">
              <div className="text-amber-300">待返工清单（镜头号 + 原因 + 建议动作）</div>
              {reworkText ? (
                <pre className="max-h-[160px] overflow-y-auto whitespace-pre-wrap font-mono text-micro leading-4">{reworkText}</pre>
              ) : (
                <div className="max-h-[160px] space-y-0.5 overflow-y-auto font-mono text-micro leading-4">
                  {rework.map((x, i) => (
                    <div key={`${i}-${x.shot_no}-${x.reason}`}>
                      {x.shot_no} | {x.reason} | {x.advice}
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-1 pt-1">
            <Button
              size="sm"
              variant="primary"
              disabled={running || !!blocked || !plan}
              onClick={() => void run()}
              title="按顺序执行：分镜 → 回填 → 出图 → 生视频"
            >
              {running ? <Loader2 size={13} /> : null}
              {running ? "执行中…" : autoOnly ? "我只要成片，直接跑" : "确认执行"}
            </Button>
            {running ? (
              <Button size="sm" variant="ghost" onClick={() => (stopRef.current = true)} title="当前这一镜结束后停止">
                停止
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="ghost"
              disabled={running}
              className="ml-auto"
              onClick={() => {
                setOpen(false);
                setSteps([]);
                setProgress(null);
                setResult(null);
              }}
            >
              收起
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}