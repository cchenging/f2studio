/**
 * 立项与设定页 · 动作层：所有 api 调用与写库动作集中在此，组件只拿回调。
 */
import { api, type Episode, type LlmResult, type LlmScene, type Project, type TopicOption } from "../../../lib/api";
import { describePlanFormat, parsePlanDetailed } from "../../../lib/plan";
import { persistPlanRows, runProject } from "../../../lib/pipeline";
import { optionToText, templateOptions, type ProjectConfig, type StylePreset } from "../../../lib/writing/shared";
import type { PrepDerived } from "./usePrepDerived";
import type { PrepState } from "./usePrepState";

export function usePrepActions({
  project,
  episodes,
  state,
  derived,
  reloadEpisodes,
  reloadProjects,
}: {
  project: Project | null;
  episodes: Episode[];
  state: PrepState;
  derived: PrepDerived;
  reloadEpisodes: (pid?: string) => Promise<void>;
  reloadProjects: () => Promise<void>;
}) {
  const {
    cfg,
    setCfg,
    setErr,
    setInfo,
    setBusy,
    setTopicDraft,
    setTopicOptions,
    setTopicPick,
    setPlanDraft,
    nameDraft,
    brief,
    genre,
    platform,
    epCount,
    topicDraft,
    sellingDraft,
    topicOptions,
    providerId,
  } = state;
  const { hasTopic, planBlocked, planParsed } = derived;

  /** 改一项配置：先落本地再整包写回 config_json（后端按列白名单部分更新，不动其它列）。 */
  async function saveCfg(patch: Partial<ProjectConfig>) {
    const next: ProjectConfig = { ...cfg, ...patch };
    setCfg(next);
    setErr("");
    try {
      await saveProject({ config_json: JSON.stringify(next) });
    } catch (e) {
      setErr(String(e));
    }
  }

  /** 选风格：config_json 记住 key，同时写进 style_prompt —— 下游画风提示真的会变。 */
  async function pickStyle(s: StylePreset) {
    const next: ProjectConfig = { ...cfg, style_key: s.key };
    setCfg(next);
    setErr("");
    setInfo(`已选择风格：${s.name}`);
    try {
      await saveProject({ config_json: JSON.stringify(next), style_prompt: s.prompt });
    } catch (e) {
      setErr(String(e));
    }
  }

  /** 作品名称：失焦或回车时落库；空名不覆盖、与原名相同不写库。 */
  async function saveName() {
    const t = nameDraft.trim().slice(0, 25);
    setErr("");
    if (!t || t === String(project?.title ?? "")) return;
    try {
      await saveProject({ title: t });
      setInfo("作品名称已保存");
    } catch (e) {
      setErr(String(e));
    }
  }

  const baseInputs = (extra: Record<string, unknown> = {}) => ({
    project_title: String(project?.title ?? "未命名项目"),
    genre: genre.trim() || String(project?.genre ?? ""),
    platform: platform.trim() || String(project?.platform ?? "抖音/快手竖屏"),
    brief: brief.trim() || String(project?.logline ?? ""),
    topic: topicDraft.trim() || String(project?.topic ?? ""),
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
      setInfo(
        typeof tip === "string" && tip
          ? tip
          : `已由「${r.provider} · ${r.model}」生成，耗时 ${Math.round(r.latency_ms / 100) / 10}s`,
      );
    } catch (e) {
      setErr(String(e));
    } finally {
      setBusy("");
    }
  }

  async function saveProject(patch: Partial<Project>) {
    if (!project) return;
    await api.upsert<Project>("project", { id: project.id, ...patch } as Partial<Project>);
    await reloadProjects();
  }

  async function applyBase(patch: Partial<Project>) {
    try {
      await saveProject(patch);
      setInfo("基础选择已保存");
    } catch (e) {
      setErr(String(e));
    }
  }

  /** 保存故事梗概 + 核心卖点（总策划案）。 */
  async function saveStory() {
    try {
      await saveProject({
        topic: topicDraft,
        logline: brief,
        genre,
        platform: platform.trim(),
        ...({ selling_points: sellingDraft } as unknown as Partial<Project>),
      });
      setInfo("策划已保存（故事梗概 + 核心卖点）");
    } catch (e) {
      setErr(`保存失败：${String(e)}`);
    }
  }

  /** 采用某一个选题方案：只把这一个方案写进 project.topic，下游不再混方案。 */
  async function pickTopic(o: TopicOption) {
    if (!project) return;
    const text = optionToText(o);
    setBusy("save");
    setErr("");
    try {
      setTopicDraft(text);
      await saveProject({
        topic: text,
        logline: brief.trim(),
        genre,
        platform: platform.trim(),
        topic_options: JSON.stringify(topicOptions),
        topic_pick: String(o.index),
      });
      setInfo(`已采用方案 ${o.index}《${o.name}》，设定与分集规划都只按这一个方案走`);
    } catch (e) {
      setErr(String(e));
    } finally {
      setBusy("");
    }
  }

  /** 通道不可用时的兜底：内置模板给 3 张可选方案卡。 */
  async function fillTemplateOptions() {
    const opts = templateOptions(genre, brief);
    setTopicOptions(opts);
    setTopicPick(0);
    setTopicDraft("");
    try {
      await saveProject({ topic_options: JSON.stringify(opts), topic_pick: "" });
      setInfo("已按当前题材填入 3 个内置方案，点「采用此方案」确定 1 个");
    } catch (e) {
      setErr(String(e));
    }
  }

  /** 生成整季规划：只出预览，不落库；解析失败把原文留给用户手改。 */
  async function genPlanDraft() {
    if (!project) return;
    if (!hasTopic) {
      setErr("还没有选定选题：先在「AI 起题」采用一个方案");
      return;
    }
    setErr("");
    setInfo("");
    setBusy("plan");
    try {
      const r = await api.generate("plan", baseInputs(), providerId || undefined);
      setPlanDraft(r.text);
      const p = parsePlanDetailed(r.text);
      if (p.rows.length === 0) {
        const path = await api.dumpRaw("plan", r.text);
        setErr(
          `解析失败：模型没给出可识别的分集格式（${p.rawLineCount} 行未命中）。原文已填入下方文本框可手改${path ? `，也已存至 ${path}` : ""}`,
        );
      } else {
        setInfo(
          `${describePlanFormat(p)}${p.skipped.length ? `，跳过 ${p.skipped.length} 行` : ""}；核对下方表格后点「按规划建整季集」`,
        );
      }
    } catch (e) {
      setErr(String(e));
    } finally {
      setBusy("");
    }
  }

  /** 落库：唯一建集路径，先校验再写，冲突不静默。 */
  async function applyPlan() {
    if (!project || planBlocked) return;
    setBusy("apply");
    setErr("");
    try {
      const { created, updated } = await persistPlanRows(project, planParsed.rows, episodes);
      await reloadEpisodes(project.id);
      setInfo(`已落库：新建 ${created} 集，更新 ${updated} 集`);
    } catch (e) {
      setErr(String(e));
    } finally {
      setBusy("");
    }
  }

  /** 把卡片编辑结果写回规划原文（原文是唯一数据源，卡片只是它的可视化编辑） */
  function planRowsToDraft(rows: { index: number; title: string; plot: string; hook: string }[]) {
    return rows.map((r) => `第${r.index}集|${r.title}|${r.plot}|${r.hook}`).join("\n");
  }
  function editPlanRow(idx: number, patch: Partial<{ title: string; plot: string; hook: string }>) {
    const rows = planParsed.rows.map((r) =>
      r.index === idx ? { index: r.index, title: r.title, plot: r.plot, hook: r.hook, ...patch } : r,
    );
    setPlanDraft(planRowsToDraft(rows));
  }
  /** 追加一集：在末尾补一行空白模板并重新解析 */
  function appendPlanRow() {
    const rows = planParsed.rows.map((r) => ({ index: r.index, title: r.title, plot: r.plot, hook: r.hook }));
    const nextIdx = (rows[rows.length - 1]?.index ?? 0) + 1;
    rows.push({ index: nextIdx, title: "", plot: "", hook: "" });
    setPlanDraft(planRowsToDraft(rows));
  }

  /** 全自动成片：按顺序跑完每集大纲 → 正文 → 定妆 → 分镜 → 出图 → 生视频。 */
  async function autoPipeline() {
    if (!project || episodes.length === 0) return;
    setBusy("plan");
    setErr("");
    setInfo("");
    try {
      const results = await runProject({
        project,
        providerId: providerId || undefined,
        steps: ["outline", "script", "dress", "shots", "images", "videos"],
        episodes,
        episodeCount: episodes.length,
        onProgress: (m: string) => setInfo(m),
        autoConfirmShotRebuild: true,
      });
      const bad = results.filter((r) => !r.ok);
      setInfo(bad.length ? `全自动完成，但有 ${bad.length} 步失败：${bad[0]?.detail ?? ""}` : "全自动跑完");
    } catch (e) {
      setErr(`全自动成片失败：${String(e)}`);
    } finally {
      setBusy("");
    }
  }

  return {
    saveCfg,
    pickStyle,
    saveName,
    saveStory,
    baseInputs,
    run,
    saveProject,
    applyBase,
    pickTopic,
    fillTemplateOptions,
    genPlanDraft,
    applyPlan,
    planRowsToDraft,
    editPlanRow,
    appendPlanRow,
    autoPipeline,
  };
}

export type PrepActions = ReturnType<typeof usePrepActions>;