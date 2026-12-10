/**
 * 剧本（剧集级）：只负责「本集大纲 + 本集正文 + 保存」，以及按勾选步骤跑批量。
 *
 * 选题 / 设定 / 分集规划已整体迁到「筹备」页（项目级），这里不再出现任何
 * 项目级写入；批量执行的范围由卡片上的单选显式声明，并与顶栏剧集选择器联动。
 */
import { useEffect, useRef, useState } from "react";
import { Check, Loader2, Save, Sparkles, Square, Wand2 } from "lucide-react";
import { api, type Episode, type LlmResult, type LlmScene, type Project, type ProviderConfig, type WorkingChange } from "../lib/api";
import {
  PIPELINE_STEPS,
  runEpisode,
  runPlan,
  runProject,
  runRefimg,
  runSetting,
  summarize,
  type GateInfo,
  type StepKey,
  type StepResult,
} from "../lib/pipeline";
import { contentHash } from "../lib/hash";
import { SCOPE_META, blockedReason, scoped } from "../lib/scope";
import { useApp } from "../store";
import { Badge, Button, Card, Field, Select, Textarea } from "../components/ui";

/** 执行范围（**不是作用域**）：只跑本集 / 跑完全季。作用域见 lib/scope.ts 的 Scope */
type PipeRange = "episode" | "all";

export function ScriptView() {
  const { project, episode, episodes, reloadEpisodes, reloadProjects } = useApp();

  const [providers, setProviders] = useState<ProviderConfig[]>([]);
  const [providerId, setProviderId] = useState("");
  const [busy, setBusy] = useState<LlmScene | "apply" | "save" | "">("");
  const [err, setErr] = useState("");
  const [info, setInfo] = useState("");

  const [epCount, setEpCount] = useState("12");
  const [outline, setOutline] = useState("");
  const [script, setScript] = useState("");
  const [dirty, setDirty] = useState(false);
  const [savedAt, setSavedAt] = useState("");

  const stopRef = useRef(false);
  const [pipeSteps, setPipeSteps] = useState<Record<StepKey, boolean>>({
    setting: false,
    plan: false,
    refimg: false,
    outline: true,
    script: true,
    dress: true,
    shots: true,
    images: true,
    videos: false,
  });
  /** 显式「重做已完成步骤」：默认关（续跑语义：已有产物一律跳过、不覆盖） */
  const [pipeRedo, setPipeRedo] = useState(false);
  const [pipeRange, setPipeRange] = useState<PipeRange>("episode");
  const [pipeRunning, setPipeRunning] = useState(false);
  const [pipeMsg, setPipeMsg] = useState("");
  const [pipeResults, setPipeResults] = useState<StepResult[]>([]);
  /** AI 对当前集内容的未处理变更（可接受 / 回滚） */
  const [changes, setChanges] = useState<WorkingChange[]>([]);

  const noProvider = providers.length === 0;
  const hasTopic = !!String(project?.topic ?? "").trim();
  const epNo = Number(episode?.index_no ?? 0);
  const epText = episode ? `第${epNo}集 · ${String(episode.title ?? "")}` : "未选剧集";

  useEffect(() => {
    void (async () => {
      try {
        const rows = await api.providers();
        const text = rows.filter((r) => r.kind === "text" && Number(r.enabled) !== 0);
        text.sort((a, b) => Number(a.priority) - Number(b.priority));
        setProviders(text);
        setProviderId((cur) => cur || (text[0]?.id ?? ""));
      } catch {
        setProviders([]);
      }
    })();
  }, []);

  useEffect(() => {
    setOutline(String(episode?.outline ?? ""));
    setScript(String(episode?.script ?? ""));
    setDirty(false);
    setSavedAt("");
    void loadChanges();
  }, [episode?.id]);

  async function loadChanges() {
    if (!episode) {
      setChanges([]);
      return;
    }
    try {
      setChanges(await api.wcList({ resourceId: episode.id, resourceType: "episode", status: "active" }));
    } catch {
      setChanges([]);
    }
  }

  /** AI 写完内容立即记一条台账：保留旧值与基线版本，供接受 / 回滚。 */
  async function recordAiChange(field: "outline" | "script", before: string, after: string, summary: string) {
    if (!episode || before === after) return;
    try {
      await api.wcRecord({
        resourceType: "episode",
        resourceId: episode.id,
        field,
        changeType: "ai_generate",
        summary,
        oldText: before,
        newText: after,
        baseVersion: contentHash(before),
        resourcePath: `episode/${episode.id}/${field}`,
        source: "ai",
      });
      await loadChanges();
    } catch {
      /* 台账失败不影响内容本身 */
    }
  }

  /** 回滚：先校验基线版本，冲突就提示而不是覆盖用户改动。 */
  async function rollback(c: WorkingChange) {
    if (!episode) return;
    const current = c.field === "script" ? script : outline;
    try {
      const r = await api.wcReject(String(c.id), contentHash(current));
      if (!r.ok || r.conflict) {
        setErr(r.message ?? "回滚失败：内容已变更，未覆盖");
        return;
      }
      if (c.field === "script") setScript(String(r.old_text ?? ""));
      else setOutline(String(r.old_text ?? ""));
      setDirty(true);
      setInfo("已回滚到 AI 修改前的内容（记得再点保存）");
      await loadChanges();
    } catch (e) {
      setErr(`回滚失败：${String(e)}`);
    }
  }

  async function acceptChange(c: WorkingChange) {
    try {
      await api.wcAccept(String(c.id));
      await loadChanges();
    } catch (e) {
      setErr(`接受失败：${String(e)}`);
    }
  }

  /** 输入一律取库里的项目字段（不再用页面草稿，避免与流水线读到不同的设定）。 */
  const baseInputs = (extra: Record<string, unknown> = {}) => ({
    project_title: String(project?.title ?? "未命名项目"),
    genre: String(project?.genre ?? ""),
    platform: String(project?.platform ?? "抖音/快手竖屏"),
    brief: String(project?.logline ?? ""),
    topic: String(project?.topic ?? ""),
    setting: String(project?.world ?? ""),
    episode_count: Math.max(1, Math.min(60, parseInt(epCount, 10) || 12)),
    ...extra,
  });

  async function run(
    scene: LlmScene,
    inputs: Record<string, unknown>,
    onDone: (r: LlmResult) => string | void | Promise<string | void>,
  ) {
    if (!project) return;
    setErr("");
    setInfo("");
    setBusy(scene);
    try {
      const r = await api.generate(scene, inputs, providerId || undefined);
      const tip = await onDone(r);
      setInfo(typeof tip === "string" && tip ? tip : `已由「${r.provider} · ${r.model}」生成，耗时 ${Math.round(r.latency_ms / 100) / 10}s`);
    } catch (e) {
      setErr(String(e));
    } finally {
      setBusy("");
    }
  }

  async function saveEpisode() {
    if (!episode) return;
    setBusy("save");
    try {
      await api.upsert<Episode>("episode", {
        ...episode,
        outline,
        script,
        // 正文指纹：拆镜时写进每个 shot.source_script_hash，用来判断分镜是否过期
        script_hash: contentHash(script),
        status: script.trim() ? "scripted" : outline.trim() ? "outlined" : "planned",
      });
      setDirty(false);
      setSavedAt(new Date().toLocaleTimeString("zh-CN", { hour12: false }));
      // 手动保存接管：用户自己存了，就把这批 AI 变更视为已接受，之后回滚不会删掉他写的内容
      try {
        const r = await api.wcAcceptAll(episode.id, "episode");
        if (r.accepted > 0) await loadChanges();
      } catch {
        /* 台账失败不影响保存 */
      }
      await reloadEpisodes(String(episode.project_id));
      setInfo(`已保存${epText}的大纲与正文`);
    } catch (e) {
      setErr(String(e));
    } finally {
      setBusy("");
    }
  }

  /** 剧集级步骤（含门控：门控在本集里执行，失败会停在该集分镜前） */
  const episodeSteps: StepKey[] = ["outline", "script", "dress", "shots", "images", "videos"];
  /** 项目级步骤（做一次；refimg 在 plan 之后） */
  const projectSteps: StepKey[] = ["setting", "plan", "refimg"];

  /** 批量执行：范围由卡片单选声明，勾 plan 也不改目标集。 */
  async function startPipeline() {
    if (!project) return;
    const picked = (Object.keys(pipeSteps) as StepKey[]).filter((k) => pipeSteps[k]);
    if (picked.length === 0) {
      setErr("至少勾选一个步骤");
      return;
    }
    if (picked.some((k) => episodeSteps.includes(k)) && !hasTopic) {
      setErr("还没选定选题：先到「筹备 · ① 选题」采用一个方案");
      return;
    }
    if (pipeRange === "episode" && !episode) {
      setErr("当前没有选中剧集：先在顶栏选一集，或把范围改成「跑完全季」");
      return;
    }

    stopRef.current = false;
    setPipeRunning(true);
    setErr("");
    setInfo("");
    setPipeResults([]);
    setPipeMsg("启动…");

    const opts = {
      project,
      providerId: providerId || undefined,
      steps: picked,
      episodeCount: Math.max(1, Math.min(60, parseInt(epCount, 10) || 12)),
      onProgress: (m: string) => setPipeMsg(m),
      shouldStop: () => stopRef.current,
      // 续跑语义：默认不重做已有产物；勾了「重做已完成步骤」才把勾选步骤全部列为 redo
      redo: pipeRedo ? picked : [],
    };

    try {
      let results: StepResult[] = [];
      if (pipeRange === "all") {
        results = await runProject({ ...opts, episodes });
      } else {
        const wantedProject = picked.filter((k) => projectSteps.includes(k));
        for (const s of wantedProject) {
          const r =
            s === "setting"
              ? await runSetting(opts)
              : s === "plan"
                ? await runPlan({ ...opts, episodes })
                : null;
          if (r) {
            results.push(r);
            if (!r.ok) break;
          }
          // refimg 是项目级批量，在 plan 之后、本集之前跑；失败只记数不阻断
          if (s === "refimg") results.push(...(await runRefimg(opts)));
        }
        // 边界 3：只勾了 dress 没勾 refimg → 先自动补跑一次 refimg（失败不阻断）
        if (!picked.includes("refimg") && picked.includes("dress")) {
          setPipeMsg("勾了定妆门控但没勾参考图候选：先自动补跑一次（失败不阻断）");
          results.push(...(await runRefimg(opts)));
        }
        if (!results.some((r) => !r.ok)) {
          const epSteps = picked.filter((k) => episodeSteps.includes(k));
          if (epSteps.length > 0) {
            // 严格使用当前选中的那一集：勾 plan 只更新集表，不改跑哪一集。
            let target: Episode | null = episode;
            if (picked.includes("plan")) {
              const fresh = await api.list<Episode>("episode", "project_id", project.id);
              fresh.sort((a, b) => Number(a.index_no) - Number(b.index_no));
              target =
                fresh.find((e) => e.id === episode?.id) ??
                fresh.find((e) => Number(e.index_no) === Number(episode?.index_no)) ??
                null;
              if (!target) {
                results.push({
                  step: "outline",
                  label: "分集",
                  ok: false,
                  detail: "刚建成的集与当前选中的集对不上，请先在顶栏选好要跑哪一集，再跑一次",
                });
              }
            }
            if (target) results.push(...(await runEpisode({ ...opts, steps: epSteps, episode: target })));
          }
        }
      }

      setPipeResults(results);
      const summary = summarize(results);
      setPipeMsg(summary);
      setInfo(results.some((r) => !r.ok) ? `${summary}，明细见下` : summary);
      await reloadEpisodes(project.id);
      await reloadProjects();
    } catch (e) {
      setErr(String(e));
    } finally {
      setPipeRunning(false);
    }
  }

  const outlineBlocked = blockedReason([
    { ok: !!project, hint: "先在「项目」页新建一个项目" },
    { ok: !!episode, hint: "当前没有选中剧集：先在顶栏选一集" },
    { ok: !noProvider, hint: "还没有可用的文本通道：到「设置」添加一个 Text 通道" },
  ]);
  const scriptBlocked = blockedReason([
    { ok: !!episode, hint: "当前没有选中剧集：先在顶栏选一集" },
    { ok: !noProvider, hint: "还没有可用的文本通道：到「设置」添加一个 Text 通道" },
    { ok: !!outline.trim(), hint: "本集还没有大纲：先点「生成本集大纲」或手写大纲" },
  ]);
  const batchBlocked = blockedReason([
    { ok: !!project, hint: "先在「项目」页新建一个项目" },
    { ok: !noProvider, hint: "还没有可用的文本通道：到「设置」添加一个 Text 通道" },
    { ok: pipeRange === "all" || !!episode, hint: "当前没有选中剧集：先在顶栏选一集，或改成「跑完全季」" },
    {
      ok: !pipeSteps.plan || hasTopic,
      hint: "勾了「分集规划」但没有选题：先到「筹备 · ① 选题」采用一个方案",
    },
  ]);
  const pickedCount = (Object.keys(pipeSteps) as StepKey[]).filter((k) => pipeSteps[k]).length;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="text-[13px] font-semibold text-ink-100">
          {episode ? `第${epNo}集 · ${String(episode.title ?? "")}` : "未选剧集"}
        </div>
        <Badge tone="neutral">剧集级</Badge>
        <span className="text-[12px] text-ink-500">这里的所有操作只作用于顶栏选中的这一集</span>
        <div className="ml-auto flex items-center gap-2">
          <span className="text-[12px] text-ink-400">文本通道</span>
          <Select
            className="h-7 w-[190px] text-[12px]"
            value={providerId}
            onChange={(e) => setProviderId(e.target.value)}
            disabled={noProvider}
            title={noProvider ? "没有可用的文本通道：到「设置」添加一个 Text 通道" : "本次生成使用的文本通道"}
          >
            {noProvider ? <option value="">未配置</option> : null}
            {providers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} · {p.model}
              </option>
            ))}
          </Select>
        </div>
      </div>

      {err ? (
        <div className="rounded-md border border-[#7a3b2e]/70 bg-[#2a1a16]/40 px-3 py-2 text-[12px] leading-5 text-[#e8a68c]">{err}</div>
      ) : null}
      {info ? (
        <div className="rounded-md border border-ink-700 bg-ink-850/60 px-3 py-2 text-[12px] leading-5 text-ink-300">{info}</div>
      ) : null}

      <Card className="space-y-2.5 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[12px] font-medium text-ink-300">批量执行</span>
          <span className="text-[12px] text-ink-400">
            勾选后按 setting → plan → refimg → outline → script → dress → shots → images → videos 顺序跑；
            参考图失败只记数，定妆门控失败会停在分镜前
          </span>
          {pipeRunning && pipeMsg ? <Badge tone="accent">{pipeMsg}</Badge> : null}
        </div>

        <div className="flex flex-wrap gap-1.5">
          {PIPELINE_STEPS.map((s) => {
            const on = pipeSteps[s.key];
            return (
              <button
                key={s.key}
                type="button"
                title={`${s.desc}\n作用域：${SCOPE_META[s.scope].label}（${SCOPE_META[s.scope].hint}）`}
                disabled={pipeRunning}
                onClick={() => setPipeSteps((v) => ({ ...v, [s.key]: !v[s.key] }))}
                className={
                  (on
                    ? "rounded border border-emerald-800/70 bg-emerald-950/30 text-emerald-300"
                    : "rounded border border-ink-800 bg-ink-950/40 text-ink-500 hover:text-ink-300") +
                  " flex items-center gap-1.5 px-2 py-1 text-[12px]"
                }
              >
                <span>
                  {on ? "+ " : ""}
                  {s.label}
                </span>
                <span
                  className={
                    s.scope === "project"
                      ? "rounded bg-sky-950/60 px-1 text-[10px] text-sky-300"
                      : s.scope === "gate"
                        ? "rounded bg-amber-950/60 px-1 text-[10px] text-amber-300"
                        : "rounded bg-ink-800/80 px-1 text-[10px] text-ink-400"
                  }
                >
                  {SCOPE_META[s.scope].label}
                </span>
              </button>
            );
          })}
        </div>

        {/* 范围：卡片单选，与顶栏剧集选择器联动，选当前集时写明是哪一集 */}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <button
            type="button"
            disabled={pipeRunning || !episode}
            onClick={() => setPipeRange("episode")}
            title={episode ? `只跑 ${epText}` : "当前没有选中剧集"}
            className={
              pipeRange === "episode"
                ? "rounded-md border border-emerald-800/70 bg-emerald-950/20 px-3 py-2 text-left"
                : "rounded-md border border-ink-800 bg-ink-950/40 px-3 py-2 text-left hover:border-ink-700"
            }
          >
            <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-ink-100">
              <span className={pipeRange === "episode" ? "text-emerald-400" : "text-ink-600"}>{pipeRange === "episode" ? "(x)" : "( )"}</span>
              {scoped("episode", "只跑", "")}：{epText}
            </div>
            <div className="mt-0.5 text-[11.5px] text-ink-500">与顶栏选中的剧集一致；勾了「分集规划」也只是更新集表，不改跑哪一集</div>
          </button>
          <button
            type="button"
            disabled={pipeRunning}
            onClick={() => setPipeRange("all")}
            title={`跑完全部 ${episodes.length} 集`}
            className={
              pipeRange === "all"
                ? "rounded-md border border-emerald-800/70 bg-emerald-950/20 px-3 py-2 text-left"
                : "rounded-md border border-ink-800 bg-ink-950/40 px-3 py-2 text-left hover:border-ink-700"
            }
          >
            <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-ink-100">
              <span className={pipeRange === "all" ? "text-emerald-400" : "text-ink-600"}>{pipeRange === "all" ? "(x)" : "( )"}</span>
              跑完全季：共 {episodes.length} 集
            </div>
            <div className="mt-0.5 text-[11.5px] text-ink-500">从第 1 集顺序跑到最后一集，连续两集全挂会自动停</div>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label
            className="flex items-center gap-1.5 text-[11.5px] text-ink-400"
            title="默认不重做已完成的内容：已有大纲 / 正文 / 分镜一律跳过（续跑语义，从失败那一步继续）。勾上才会按新上游重算并覆盖。"
          >
            <input
              type="checkbox"
              className="h-3.5 w-3.5 accent-[#e08a3c]"
              checked={pipeRedo}
              disabled={pipeRunning}
              onChange={(e) => setPipeRedo(e.target.checked)}
            />
            重做已完成步骤（默认续跑，不覆盖）
          </label>
          <Button size="sm" variant="primary" disabled={pipeRunning || !!batchBlocked} title={batchBlocked ?? `按上面的范围执行 ${pickedCount} 个步骤`} onClick={() => void startPipeline()}>
            {pipeRunning ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
            {pipeRunning ? "执行中…" : `按所选范围执行 ${pickedCount} 步`}
          </Button>
          <Button
            size="sm"
            disabled={!pipeRunning}
            title={pipeRunning ? "在当前镜头/当前集结束后停止" : "当前没有正在执行的任务"}
            onClick={() => {
              stopRef.current = true;
              setPipeMsg("正在中止…");
            }}
          >
            <Square size={12} /> 中止
          </Button>
          {!pipeRunning && pipeResults.length ? <span className="text-[12px] text-ink-500">{summarize(pipeResults)}</span> : null}
        </div>

        {(() => {
          // 门控失败要显眼：直接列「还差谁」，并说明续跑不会重跑已完成步骤
          const gates = pipeResults.filter((r) => r.gate && !r.ok);
          if (gates.length === 0) return null;
          return (
            <div className="space-y-1 rounded-md border border-amber-900/70 bg-amber-950/25 px-3 py-2 text-[12px] leading-5 text-amber-300">
              {gates.map((r) => {
                const g = r.gate as GateInfo;
                return (
                  <div key={`${g.episode_id}-gate`}>
                    <div className="font-medium">
                      第 {g.episode_no} 集 · 定妆未确认（已定妆 {g.confirmed}/{g.total}），已停在分镜前
                    </div>
                    <div className="text-amber-400/90">
                      还差：{g.pending.map((p) => p.name).join("、") || "—"}
                      {g.unbound > 0 ? `；另有 ${g.unbound} 个镜头未绑定角色（门控无从判定）` : ""}
                    </div>
                    <div className="text-amber-500/80">
                      判定依据：{g.basis}（不看 ref_images）。补完定妆后直接点「执行」即可从这一步续跑，本集已有的大纲 / 正文不会重跑；
                      分镜页镜头卡的「定妆」抽屉里也能就地完成。
                    </div>
                  </div>
                );
              })}
            </div>
          );
        })()}

        {pipeResults.length ? (
          <div className="max-h-40 overflow-auto rounded-md border border-ink-800 bg-ink-950/40 p-2">
            <table className="w-full text-[12px]">
              <thead>
                <tr className="text-ink-400">
                  <th className="py-0.5 pr-2 text-left font-normal">集</th>
                  <th className="py-0.5 pr-2 text-left font-normal">步骤</th>
                  <th className="py-0.5 pr-2 text-left font-normal">结果</th>
                  <th className="py-0.5 text-left font-normal">明细</th>
                </tr>
              </thead>
              <tbody>
                {pipeResults.map((r, i) => (
                  <tr key={i} className="border-t border-ink-800/70">
                    <td className="py-0.5 pr-2 font-mono text-ink-500">{r.episodeNo ? String(r.episodeNo).padStart(2, "0") : "—"}</td>
                    <td className="py-0.5 pr-2 text-ink-300">{r.label}</td>
                    <td className={r.ok ? "py-0.5 pr-2 text-emerald-400" : "py-0.5 pr-2 text-red-400"}>{r.ok ? "OK" : "失败"}</td>
                    <td className="py-0.5 text-ink-400">{r.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </Card>

      {!episode ? (
        <div className="rounded-lg border border-dashed border-ink-800 px-6 py-14 text-center text-[12.5px] text-ink-500">
          当前项目还没有剧集。去「筹备 · ③ 分集规划」生成全季规划并建集，或在「项目」页手工添加一集。
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              disabled={busy === "outline" || !!outlineBlocked}
              title={outlineBlocked ?? `按${epText}的选题与设定生成 8-14 个节拍（只填下方文本框，不落库）`}
              onClick={() =>
                void run(
                  "outline",
                  baseInputs({ ep_index: epNo, episode_title: String(episode.title ?? ""), outline }),
                  async (r) => {
                    const before = outline;
                    setOutline(r.text);
                    setDirty(true);
                    await recordAiChange("outline", before, r.text, "AI 生成本集大纲");
                  },
                )
              }
            >
              {busy === "outline" ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
              {busy === "outline" ? "生成中…" : scoped("episode", "生成", "大纲")}
            </Button>
            <Button
              disabled={busy === "script" || !!scriptBlocked}
              title={scriptBlocked ?? `按上方大纲写${epText}的 800-1200 字正文（只填文本框，需点保存才落库）`}
              onClick={() =>
                void run(
                  "script",
                  baseInputs({ ep_index: epNo, episode_title: String(episode.title ?? ""), outline }),
                  async (r) => {
                    const before = script;
                    setScript(r.text);
                    setDirty(true);
                    await recordAiChange("script", before, r.text, "AI 生成" + epText + "正文");
                  },
                )
              }
            >
              {busy === "script" ? <Loader2 size={14} className="animate-spin" /> : <Wand2 size={14} />}
              {busy === "script" ? "生成中…" : scoped("episode", "按大纲生成", "正文")}
            </Button>
            {savedAt && !dirty ? (
              <span className="flex items-center gap-1 text-[12px] text-emerald-500">
                <Check size={12} /> 已保存 {savedAt}
              </span>
            ) : null}
            {dirty ? <span className="text-[12px] text-amber-400">有未保存的修改（分镜读的是已保存版本）</span> : null}
            <div className="ml-auto flex items-center gap-2">
              <span className="text-[12px] text-ink-400">{script.replace(/\s/g, "").length} 字</span>
              <Button
                variant="primary"
                disabled={busy === "save" || !dirty}
                title={dirty ? `保存${epText}的大纲与正文` : "没有修改需要保存"}
                onClick={() => void saveEpisode()}
              >
                {busy === "save" ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                {busy === "save" ? "保存中…" : scoped("episode", "保存", "")}
              </Button>
            </div>
          </div>

          {changes.length > 0 ? (
            <div className="rounded-md border border-indigo-900/60 bg-indigo-950/20 px-3 py-2 text-[12px] leading-5 text-indigo-300">
              <div className="flex items-center gap-2">
                <span className="font-medium">AI 修改过 {changes.length} 处</span>
                <span className="text-indigo-400/70">回滚会校验基线版本：内容被你改过就拒绝覆盖</span>
              </div>
              <ul className="mt-1 space-y-1">
                {changes.map((c) => (
                  <li key={String(c.id)} className="flex flex-wrap items-center gap-2">
                    <span className="rounded border border-indigo-800/60 px-1.5 py-0.5 text-[11px]">
                      {c.field === "script" ? "正文" : "大纲"}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-indigo-200/80">
                      {String(c.summary ?? "")}（旧 {(String(c.old_text ?? "").match(/\S/g) ?? []).length} 字 → 新{" "}
                      {(String(c.new_text ?? "").match(/\S/g) ?? []).length} 字）
                    </span>
                    <Button size="sm" variant="ghost" title="确认保留 AI 改后的版本" onClick={() => void acceptChange(c)}>
                      接受
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-amber-400/80 hover:text-amber-300"
                      title="回滚到 AI 改之前的版本（若你已改动内容则不覆盖）"
                      onClick={() => void rollback(c)}
                    >
                      回滚
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]">
            <Card className="p-3">
              <Field label="本集大纲" hint="每行一个节拍，后续分镜从这里拆镜头">
                <Textarea
                  rows={18}
                  className="font-mono text-[12px] leading-6"
                  value={outline}
                  onChange={(e) => {
                    setOutline(e.target.value);
                    setDirty(true);
                  }}
                  placeholder={"1. 主角接到跨界面订单\n2. 误闯山门被当邪修\n3. 用保温箱反杀"}
                />
              </Field>
            </Card>
            <Card className="p-3">
              <Field label="本集正文" hint="分镜按已保存的正文拆镜；台词最终以镜头里的 dialogue 为准（字幕从这里来）">
                <Textarea
                  rows={18}
                  value={script}
                  onChange={(e) => {
                    setScript(e.target.value);
                    setDirty(true);
                  }}
                  placeholder={"场景一 山门 · 夜 · 外\n\n外卖员（扛着保温箱）：您点的渡劫套餐到了。"}
                />
              </Field>
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}
