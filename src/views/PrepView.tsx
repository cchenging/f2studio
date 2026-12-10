/**
 * 筹备（项目级）：① 选题 → ② 设定 → ③ 分集规划。
 *
 * 这三步都作用于「整个项目」，与剧集无关，所以从剧本页拆出来单独成页；
 * 剧本页只留「大纲与正文」这一件剧集级的事。
 * 逻辑直接复用原 ScriptView 的实现，只重排了界面与文案。
 */
import { useEffect, useMemo, useState } from "react";
import { Check, Loader2, Save, Sparkles } from "lucide-react";
import {
  api,
  type Character,
  type Episode,
  type LlmResult,
  type LlmScene,
  type Project,
  type ProviderConfig,
  type SettingPayload,
  type TopicOption,
} from "../lib/api";
import { parseSettingDraft } from "../lib/draftJson";
import { contentHash } from "../lib/hash";
import { describePlanFormat, parsePlanDetailed, validatePlanRows } from "../lib/plan";
import { persistPlanRows, runSetting } from "../lib/pipeline";
import { blockedReason, scoped } from "../lib/scope";
import { useApp } from "../store";
import { Badge, Button, Card, Field, Input, Select, Textarea } from "../components/ui";

type Step = "topic" | "setting" | "plan";

const STEPS: { key: Step; label: string; hint: string }[] = [
  { key: "topic", label: "① 选题", hint: "项目级：生成 3 个方案并选定 1 个" },
  { key: "setting", label: "② 设定", hint: "项目级：世界观 / 人物 / 道具 / 场景" },
  { key: "plan", label: "③ 分集规划", hint: "全季：生成整季规划并建集" },
];

function readOptions(p: Project | null): TopicOption[] {
  const raw = p?.topic_options;
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? (v as TopicOption[]) : [];
  } catch {
    return [];
  }
}

function optionToText(o: TopicOption): string {
  return [`【剧名】${o.name}`, `【卖点】${o.selling}`, `【核心冲突】${o.conflict}`, `【前三集钩子】${o.hooks}`].join("\n");
}

/** 不依赖模型的兜底方案：通道不可用时也能拿到三张可选卡片。 */
function templateOptions(genre: string, brief: string): TopicOption[] {
  const g = genre.trim() || "都市异能爽剧";
  const b = brief.trim() || "主角被生活逼到墙角，突然拿到一个不合常理的能力";
  const seeds = [
    { name: `${g}·第一单`, selling: `${b}，开场 15 秒进冲突`, conflict: "主角只想按时交付，却被两方势力当成关键筹码" },
    { name: `${g}·代价`, selling: `${b}，能力每次使用都要付出可见代价`, conflict: "主角要救一个人，代价是自己少活一天" },
    { name: `${g}·反杀`, selling: `${b}，弱者靠规则漏洞反杀`, conflict: "对手握着主角的致命把柄，主角只能用更狠的规则翻盘" },
  ];
  return seeds.map((s, i) => ({
    index: i + 1,
    name: s.name,
    selling: s.selling,
    conflict: s.conflict,
    hooks: "第1集亮出能力；第2集代价显形；第3集强者登场",
    raw: `【剧名】${s.name}\n【卖点】${s.selling}\n【核心冲突】${s.conflict}\n【前三集钩子】第1集亮出能力；第2集代价显形；第3集强者登场`,
  }));
}

const GENRE_PRESETS = ["都市异能爽剧", "修仙玄幻", "悬疑反转", "甜宠恋爱", "末世废土", "科幻赛博", "古装权谋", "搞笑日常"];
const PLATFORM_PRESETS = ["抖音/快手竖屏", "视频号竖屏", "B站横屏", "小红书竖屏", "YouTube Shorts"];
const EP_COUNT_PRESETS = ["6", "12", "24", "36"];
const BRIEF_PRESETS = [
  "外卖员靠保温箱横穿修仙界",
  "被裁员的中年人捡到一块能暂停时间的手表",
  "相亲软件匹配到三百年后的自己",
  "殡仪馆夜班师能听见尸体说最后一句话",
];
const STYLE_PRESETS = ["国漫厚涂", "日系赛璐璐", "写实电影感", "3D 卡通渲染", "水墨国风", "赛博霓虹"];
const WORLD_PRESETS = [
  "双界并存：都市与修仙界互通，跨界要付代价",
  "现代都市隐藏异能：能力不能被普通人发现",
  "未来星际：殖民舰队与失联母星",
  "古代宗门：师徒制与严明辈分",
];

function Pick({ label, active, onClick, disabled }: { label: string; active: boolean; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={[
        "f2-focus rounded-full border px-2.5 py-1 text-[12px] leading-none transition-colors",
        active
          ? "border-emerald-700/80 bg-emerald-950/40 text-emerald-300"
          : "border-ink-800 bg-ink-950/40 text-ink-400 hover:border-ink-700 hover:text-ink-200",
        disabled ? "cursor-not-allowed opacity-50" : "",
      ].join(" ")}
    >
      {label}
    </button>
  );
}

export function PrepView() {
  const { project, episodes, reloadEpisodes, reloadProjects } = useApp();

  const [step, setStep] = useState<Step>("topic");
  const [providers, setProviders] = useState<ProviderConfig[]>([]);
  const [providerId, setProviderId] = useState("");
  const [busy, setBusy] = useState<LlmScene | "apply" | "save" | "">("");
  const [err, setErr] = useState("");
  const [info, setInfo] = useState("");

  const [brief, setBrief] = useState("");
  const [genre, setGenre] = useState("");
  const [platform, setPlatform] = useState("");
  const [stylePrompt, setStylePrompt] = useState("");
  const [epCount, setEpCount] = useState("12");
  const [topicDraft, setTopicDraft] = useState("");
  const [settingDraft, setSettingDraft] = useState("");
  const [parsed, setParsed] = useState<SettingPayload | null>(null);
  const [planDraft, setPlanDraft] = useState("");
  const [topicOptions, setTopicOptions] = useState<TopicOption[]>([]);
  const [topicPick, setTopicPick] = useState(0);

  const noProvider = providers.length === 0;
  const hasTopic = !!String(topicDraft.trim() || project?.topic || "").trim();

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
    setBrief(String(project?.logline ?? ""));
    setGenre(String(project?.genre ?? ""));
    setPlatform(String(project?.platform ?? ""));
    setStylePrompt(String(project?.style_prompt ?? ""));
    setTopicDraft(String(project?.topic ?? ""));
    setSettingDraft(String(project?.world ?? ""));
    setParsed(null);
    setPlanDraft("");
    setErr("");
    setInfo("");
  }, [project?.id]);

  useEffect(() => {
    setTopicOptions(readOptions(project));
    setTopicPick(Number(project?.topic_pick ?? 0) || 0);
  }, [project]);

  const baseInputs = (extra: Record<string, unknown> = {}) => ({
    project_title: String(project?.title ?? "未命名项目"),
    genre: genre.trim() || String(project?.genre ?? ""),
    platform: platform.trim() || String(project?.platform ?? "抖音/快手竖屏"),
    brief: brief.trim() || String(project?.logline ?? ""),
    topic: topicDraft.trim() || String(project?.topic ?? ""),
    setting: settingDraft.trim() || String(project?.world ?? ""),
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

  /** 设定一键：生成并直接入库（失败则把原始返回灌进文本框，手改后可再点「设定入库」）。 */
  async function autoSetting() {
    if (!project) return;
    setErr("");
    setInfo("");
    setBusy("setting");
    try {
      let cur = project;
      const topicText = topicDraft.trim();
      if (topicText && topicText !== String(project.topic ?? "").trim()) {
        await api.upsert<Project>("project", { id: project.id, topic: topicText } as Partial<Project>);
        cur = { ...project, topic: topicText };
      }
      const prevWorld = String(cur.world ?? "");
      const r = await runSetting({ project: cur, providerId: providerId || undefined, steps: ["setting"], onProgress: setInfo });
      if (r.ok) {
        // 台账：设定是 AI 改的，留一条可回滚记录（world 字段）
        try {
          const nextWorld = String(r.parsed?.world ?? r.rawText ?? "");
          if (nextWorld && nextWorld !== prevWorld) {
            await api.wcRecord({
              resourceType: "project",
              resourceId: project.id,
              field: "world",
              changeType: "ai_setting",
              summary: "AI 生成项目设定",
              oldText: prevWorld,
              newText: nextWorld,
              baseVersion: contentHash(prevWorld),
              resourcePath: `project/${project.id}/world`,
            });
          }
        } catch {
          /* 台账失败不影响入库 */
        }
        setParsed(r.parsed ?? (settingDraft.trim() ? parseSettingDraft(settingDraft) : null));
        if (r.rawText) setSettingDraft(r.rawText);
        setInfo(`设定已生成并入库：${r.detail}，可到「资产」里查看参考图`);
        await reloadProjects();
      } else {
        setParsed(null);
        if (r.rawText && r.rawText.trim()) setSettingDraft(r.rawText);
        setErr(r.detail);
      }
    } catch (e) {
      setErr(String(e));
    } finally {
      setBusy("");
    }
  }

  /** 设定入库：优先按文本框当前内容解析（手改后立即生效），再写入资产表。 */
  async function saveSetting() {
    if (!project) return;
    if (!parsed && !settingDraft.trim()) return;
    setBusy("save");
    setErr("");
    try {
      const fromDraft = settingDraft.trim() ? parseSettingDraft(settingDraft) : null;
      const payload = fromDraft ?? parsed;
      if (fromDraft && !parsed) setParsed(fromDraft);
      await saveProject({ world: String(payload?.world ?? settingDraft) });
      if (!payload) {
        setInfo("已保存世界观文本；但这段文本还解析不出结构化设定。请改成 JSON（world 是字符串，characters / props / locations 是数组）后再点一次「设定入库」");
        return;
      }
      const existChars = await api.list<Character>("character", "project_id", project.id);
      for (const c of payload.characters ?? []) {
        if (!c?.name) continue;
        const old = existChars.find((x) => String(x.name) === c.name);
        await api.upsert<Character>("character", {
          ...(old ?? {}),
          project_id: project.id,
          name: c.name,
          role: c.role ?? String(old?.role ?? ""),
          identity: c.identity ?? "",
          personality: c.personality ?? "",
          appearance: c.appearance ?? String(old?.appearance ?? ""),
          goal: c.goal ?? "",
        });
      }
      for (const p of payload.props ?? []) {
        if (!p?.name) continue;
        await api.save("prop", {
          project_id: project.id,
          name: p.name,
          appearance: p.desc ?? "",
          func_desc: p.function ?? "",
        });
      }
      for (const l of payload.locations ?? []) {
        if (!l?.name) continue;
        await api.save("location", {
          project_id: project.id,
          name: l.name,
          appearance: l.desc ?? "",
          atmosphere: l.atmosphere ?? "",
        });
      }
      setInfo(
        `设定已入库：${(payload.characters ?? []).length} 个人物 / ${(payload.props ?? []).length} 个道具 / ${(payload.locations ?? []).length} 个场景`,
      );
    } catch (e) {
      setErr(String(e));
    } finally {
      setBusy("");
    }
  }

  const planParsed = useMemo(() => parsePlanDetailed(planDraft), [planDraft]);
  const planIssues = useMemo(() => validatePlanRows(planParsed.rows, episodes), [planParsed, episodes]);
  const planBlocked = blockedReason([
    { ok: planParsed.rows.length > 0, hint: "还没有可用规划：先点「生成全季分集规划」，或在下方文本框里手写" },
    {
      ok: planIssues.length === 0,
      hint: `规划有 ${planIssues.length} 个问题待修：${planIssues[0]?.message ?? ""}`,
    },
  ]);

  /** 生成全季规划：只出预览，不落库；解析失败把原文留给用户手改。 */
  async function genPlanDraft() {
    if (!project) return;
    if (!hasTopic) {
      setErr("还没有选定选题：先在「① 选题」采用一个方案");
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
        setInfo(`${describePlanFormat(p)}${p.skipped.length ? `，跳过 ${p.skipped.length} 行` : ""}；核对下方表格后点「按规划建全季集」`);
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

  const genTopicBlocked = blockedReason([
    { ok: !!project, hint: "先在「项目」页新建一个项目" },
    { ok: !noProvider, hint: "还没有可用的文本通道：到「设置」添加一个 Text 通道" },
  ]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="text-[13px] font-semibold text-ink-100">{String(project?.title ?? "")}</div>
        <Badge tone="neutral">项目级</Badge>
        <span className="text-[12px] text-ink-500">这里的操作作用于整个项目，与选中的剧集无关</span>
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

      <div className="flex flex-wrap gap-1.5">
        {STEPS.map((s) => (
          <Button
            key={s.key}
            size="sm"
            variant={step === s.key ? "primary" : "outline"}
            onClick={() => setStep(s.key)}
            title={s.hint}
          >
            {s.label}
          </Button>
        ))}
      </div>

      {err ? (
        <div className="rounded-md border border-[#7a3b2e]/70 bg-[#2a1a16]/40 px-3 py-2 text-[12px] leading-5 text-[#e8a68c]">{err}</div>
      ) : null}
      {info ? (
        <div className="rounded-md border border-ink-700 bg-ink-850/60 px-3 py-2 text-[12px] leading-5 text-ink-300">{info}</div>
      ) : null}

      {step === "topic" ? (
        <div className="grid grid-cols-1 gap-3 xl:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
          <Card className="space-y-3 p-3">
            <Field label="题材调性" hint="决定模型给的方案风格">
              <div className="flex flex-wrap gap-1.5">
                {GENRE_PRESETS.map((v) => (
                  <Pick
                    key={v}
                    label={v}
                    active={genre.trim() === v}
                    onClick={() => {
                      setGenre(v);
                      void applyBase({ genre: v });
                    }}
                  />
                ))}
              </div>
              <Input className="mt-2" value={genre} onChange={(e) => setGenre(e.target.value)} placeholder="也可以自己填" />
            </Field>
            <Field label="目标平台" hint="决定画幅与节奏">
              <div className="flex flex-wrap gap-1.5">
                {PLATFORM_PRESETS.map((v) => (
                  <Pick
                    key={v}
                    label={v}
                    active={platform.trim() === v}
                    onClick={() => {
                      setPlatform(v);
                      void applyBase({ platform: v });
                    }}
                  />
                ))}
              </div>
            </Field>
            <Field label="一句话梗概">
              <Textarea rows={3} value={brief} onChange={(e) => setBrief(e.target.value)} placeholder="主角一句话干什么" />
            </Field>
            <Button
              variant="primary"
              className="w-full"
              disabled={busy === "topic" || !!genTopicBlocked}
              title={genTopicBlocked ?? "生成 3 个选题方案（不落库，采用后才写入项目）"}
              onClick={() =>
                void run("topic", baseInputs(), async (r) => {
                  setTopicDraft(r.text);
                  const opts = Array.isArray(r.options) ? r.options : [];
                  setTopicOptions(opts);
                  setTopicPick(0);
                  if (opts.length) {
                    try {
                      await saveProject({ topic_options: JSON.stringify(opts) });
                    } catch (e) {
                      throw new Error(`选题方案落库失败：${String(e)}`);
                    }
                  }
                  return opts.length
                    ? `模型给了 ${opts.length} 个方案，右侧点「采用此方案」选定 1 个再往下`
                    : "没切出结构化方案，可手动整理下方文本后存为选题";
                })
              }
            >
              {busy === "topic" ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
              {busy === "topic" ? "生成中…" : scoped("project", "生成", "级选题方案 ×3")}
            </Button>
            <Button size="sm" className="w-full" onClick={() => void fillTemplateOptions()} title="不走模型，用内置模板占三张卡">
              用内置模板出 3 个方案
            </Button>
          </Card>

          <Card className="space-y-3 p-3">
            <div className="text-[12px] font-medium text-ink-300">候选方案</div>
            {topicOptions.length === 0 ? (
              <p className="text-[12px] leading-relaxed text-ink-400">还没有候选方案：点左侧生成，或用内置模板占三张卡。</p>
            ) : (
              <div className="space-y-2">
                {topicOptions.map((o) => (
                  <div
                    key={o.index}
                    className={
                      topicPick === o.index
                        ? "rounded-md border border-emerald-800/70 bg-emerald-950/20 p-2"
                        : "rounded-md border border-ink-800 bg-ink-950/40 p-2"
                    }
                  >
                    <div className="flex items-center gap-2">
                      <Badge tone="accent">{o.index}</Badge>
                      <span className="text-[12.5px] font-medium text-ink-100">{o.name}</span>
                      <Button
                        size="sm"
                        className="ml-auto"
                        disabled={busy === "save"}
                        title={`采用方案 ${o.index}，写入项目选题（项目级）`}
                        onClick={() => void pickTopic(o)}
                      >
                        <Check size={12} /> 采用此方案
                      </Button>
                    </div>
                    <p className="mt-1 text-[12px] leading-relaxed text-ink-400">{o.selling}</p>
                    <p className="text-[12px] leading-relaxed text-ink-500">{o.conflict}</p>
                  </div>
                ))}
              </div>
            )}
            <Field label="已定选题（下游唯一输入）" hint="采用方案后自动回填，也可直接手写">
              <Textarea rows={7} className="text-[12.5px] leading-6" value={topicDraft} onChange={(e) => setTopicDraft(e.target.value)} />
            </Field>
            <Button
              className="w-full"
              disabled={busy === "save" || !topicDraft.trim()}
              title={topicDraft.trim() ? "把文本框内容存为项目选题" : "文本框为空，先写选题或采用一个方案"}
              onClick={() =>
                void (async () => {
                  try {
                    await saveProject({
                      topic: topicDraft,
                      logline: brief,
                      genre,
                      platform: platform.trim(),
                      topic_options: JSON.stringify(topicOptions),
                    });
                    setInfo("选题已保存");
                  } catch (e) {
                    setErr(`选题保存失败：${String(e)}`);
                  }
                })()
              }
            >
              <Save size={14} /> 存为手写选题
            </Button>
          </Card>
        </div>
      ) : null}

      {step === "setting" ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="primary"
              disabled={busy === "setting" || !!blockedReason([
                { ok: !!project, hint: "先在「项目」页新建一个项目" },
                { ok: !noProvider, hint: "还没有可用的文本通道：到「设置」添加一个 Text 通道" },
                { ok: hasTopic, hint: "还没有选定选题：先回「① 选题」采用一个方案" },
              ])}
              title={
                blockedReason([
                  { ok: !!project, hint: "先在「项目」页新建一个项目" },
                  { ok: !noProvider, hint: "还没有可用的文本通道：到「设置」添加一个 Text 通道" },
                  { ok: hasTopic, hint: "还没有选定选题：先回「① 选题」采用一个方案" },
                ]) ?? "生成设定（人物/道具/场景）并直接写入项目资产表"
              }
              onClick={() => void autoSetting()}
            >
              {busy === "setting" ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
              {busy === "setting" ? "生成中…" : scoped("project", "生成", "级设定并入库")}
            </Button>
            <Button
              disabled={busy === "save" || (!parsed && !settingDraft.trim())}
              title={parsed || settingDraft.trim() ? "把文本框内容按 JSON 解析后写入资产表" : "还没有设定文本：先生成，或直接把 JSON 粘到下方文本框"}
              onClick={() => void saveSetting()}
            >
              <Save size={14} /> {scoped("project", "", "级设定入库")}
            </Button>
            <span className="text-[12px] text-ink-400">
              {parsed ? "已解析出结构化设定，可在右侧核对" : settingDraft.trim() ? "未解析：可手改下方 JSON 再入库" : "一次点完：成功自动入库，失败自动把原文填到下方"}
            </span>
          </div>

          <Card className="space-y-2.5 p-3">
            <Field label="画面风格" hint="点一下写入项目画风前缀，出图与生视频都按它走">
              <div className="flex flex-wrap gap-1.5">
                {STYLE_PRESETS.map((v) => (
                  <Pick
                    key={v}
                    label={v}
                    active={stylePrompt.trim() === v}
                    onClick={() => {
                      setStylePrompt(v);
                      void applyBase({ style_prompt: v });
                    }}
                  />
                ))}
              </div>
            </Field>
            <Field label="世界观模板" hint="点一个当起点，再让模型补人物与道具；点「设定入库」才算定下来">
              <div className="flex flex-wrap gap-1.5">
                {WORLD_PRESETS.map((v) => (
                  <Pick
                    key={v}
                    label={v}
                    active={settingDraft.includes(v)}
                    onClick={() => {
                      const base = settingDraft.trim();
                      if (base.includes(v)) return;
                      setSettingDraft(base ? `${base}\n${v}` : v);
                    }}
                  />
                ))}
              </div>
            </Field>
          </Card>

          <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
            <Card className="p-3">
              <Field label="世界观 / 模型原始输出" hint="结构化内容入库后，这里仍可手工修订">
                <Textarea rows={16} className="text-[12px] leading-6" value={settingDraft} onChange={(e) => setSettingDraft(e.target.value)} />
              </Field>
            </Card>
            <Card className="p-3">
              <div className="mb-2 text-[12px] font-medium text-ink-300">结构化解析</div>
              {parsed ? (
                <div className="max-h-[420px] space-y-2 overflow-auto">
                  <div className="rounded-md border border-ink-800 bg-ink-950/40 p-2">
                    <div className="mb-1 text-[12px] text-ink-500">世界观</div>
                    <p className="whitespace-pre-wrap text-[12px] leading-relaxed text-ink-300">{String(parsed.world ?? "（空）")}</p>
                  </div>
                  {(parsed.characters ?? []).map((c, i) => (
                    <div key={`c${i}`} className="rounded-md border border-ink-800 bg-ink-950/40 p-2">
                      <div className="flex items-center gap-1.5">
                        <Badge tone="accent">{c.role || "角色"}</Badge>
                        <span className="text-[12px] font-medium text-ink-200">{c.name}</span>
                      </div>
                      <p className="mt-1 text-[12px] leading-relaxed text-ink-500">
                        {[c.identity, c.personality, c.appearance, c.goal].filter(Boolean).join(" · ")}
                      </p>
                    </div>
                  ))}
                  {(parsed.props ?? []).length ? (
                    <p className="text-[12px] leading-relaxed text-ink-500">道具：{(parsed.props ?? []).map((x) => x.name).filter(Boolean).join("、")}</p>
                  ) : null}
                  {(parsed.locations ?? []).length ? (
                    <p className="text-[12px] leading-relaxed text-ink-500">场景：{(parsed.locations ?? []).map((x) => x.name).filter(Boolean).join("、")}</p>
                  ) : null}
                </div>
              ) : (
                <p className="text-[12px] leading-relaxed text-ink-400">生成成功后这里会列出人物、道具与场景，点「设定入库」写入资产表。</p>
              )}
            </Card>
          </div>
        </div>
      ) : null}

      {step === "plan" ? (
        <div className="space-y-3">
          <Card className="space-y-3 p-3">
            <div className="flex flex-wrap items-end gap-3">
              <Field label="整季集数（目标值，可超出）">
                <div className="flex items-center gap-1.5">
                  <Input className="w-[92px]" value={epCount} onChange={(e) => setEpCount(e.target.value)} inputMode="numeric" />
                  {EP_COUNT_PRESETS.map((v) => (
                    <Pick key={v} label={`${v} 集`} active={epCount === v} onClick={() => setEpCount(v)} />
                  ))}
                </div>
              </Field>
              <Button
                variant="primary"
                disabled={busy === "plan" || !!blockedReason([
                  { ok: !!project, hint: "先在「项目」页新建一个项目" },
                  { ok: !noProvider, hint: "还没有可用的文本通道：到「设置」添加一个 Text 通道" },
                  { ok: hasTopic, hint: "还没有选定选题：先回「① 选题」采用一个方案" },
                ])}
                title={
                  blockedReason([
                    { ok: !!project, hint: "先在「项目」页新建一个项目" },
                    { ok: !noProvider, hint: "还没有可用的文本通道：到「设置」添加一个 Text 通道" },
                    { ok: hasTopic, hint: "还没有选定选题：先回「① 选题」采用一个方案" },
                  ]) ?? "生成整季分集规划（只出预览，确认后再落库）"
                }
                onClick={() => void genPlanDraft()}
              >
                {busy === "plan" ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
                {busy === "plan" ? "生成中…" : scoped("season", "生成", "分集规划")}
              </Button>
              <Button
                disabled={busy === "apply" || !!planBlocked}
                title={planBlocked ?? `把下面 ${planParsed.rows.length} 集写入项目（同号视为更新）`}
                onClick={() => void applyPlan()}
              >
                <Save size={14} /> {busy === "apply" ? "写入中…" : scoped("season", "按规划建", ` ${planParsed.rows.length} 集`)}
              </Button>
              <span className="text-[12px] text-ink-500">{describePlanFormat(planParsed)}</span>
            </div>

            {planIssues.length > 0 ? (
              <div className="rounded-md border border-[#7a6b2e]/60 bg-[#241f14]/40 px-3 py-2 text-[12px] leading-5 text-[#d8c48c]">
                建集校验发现 {planIssues.length} 个问题，改好才能落库：
                <ul className="mt-1 list-disc pl-5">
                  {planIssues.slice(0, 5).map((i, k) => (
                    <li key={k}>{i.message}</li>
                  ))}
                </ul>
              </div>
            ) : null}

            {planParsed.rows.length > 0 ? (
              <div className="max-h-64 overflow-auto rounded-md border border-ink-800">
                <table className="w-full text-[12px]">
                  <thead className="bg-ink-850/80 text-ink-400">
                    <tr>
                      <th className="px-2 py-1 text-left font-normal">集</th>
                      <th className="px-2 py-1 text-left font-normal">标题</th>
                      <th className="px-2 py-1 text-left font-normal">本集剧情</th>
                      <th className="px-2 py-1 text-left font-normal">结尾钩子</th>
                    </tr>
                  </thead>
                  <tbody>
                    {planParsed.rows.map((r) => (
                      <tr key={r.index} className="border-t border-ink-800/70">
                        <td className="px-2 py-1 font-mono text-ink-400">{String(r.index).padStart(2, "0")}</td>
                        <td className="px-2 py-1 text-ink-100">{r.title || "—"}</td>
                        <td className="px-2 py-1 text-ink-400">{r.plot || "—"}</td>
                        <td className="px-2 py-1 text-ink-400">{r.hook || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}

            <Field label="规划原文（可直接改，改完自动重新解析）" hint="支持竖线、全角竖线、markdown 表格、冒号式；解析失败时这里就是模型原文">
              <Textarea
                rows={14}
                className="font-mono text-[12px] leading-6"
                value={planDraft}
                onChange={(e) => setPlanDraft(e.target.value)}
                placeholder={"第1集|保温箱渡劫|主角被误认邪修|山门崩塌露出界门\n第2集|误认邪修|执法者追上门|保温箱里掉出灵果"}
              />
            </Field>
            {planParsed.skipped.length > 0 ? (
              <p className="text-[11.5px] text-ink-500">
                跳过 {planParsed.skipped.length} 行：{planParsed.skipped.slice(0, 3).map((s) => `${s.reason}「${s.line.slice(0, 16)}${s.line.length > 16 ? "…" : ""}」`).join("；")}
              </p>
            ) : null}
          </Card>
        </div>
      ) : null}
    </div>
  );
}