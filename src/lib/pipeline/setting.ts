import { api, type Character, type Episode, type LlmResult, type Project, type SettingPayload, type Shot } from "../api";
import { buildCostumeCharacters, isLocked, joinLockedScripts, lockedEpisodes, lockedSkipDetail } from "../episodeLock";
import {
  describePlanFormat,
  llmShotsToRows,
  parsePlanDetailed,
  splitScriptToShots,
  validatePlanRows,
  type PlanRow,
  type PreviewShot,
} from "../shots";
import { baseInputs, errText, labelOf, whyUnparsable } from "./shared";
import type { PipelineOpts, StepResult } from "./shared";

/* ------------------------------------------------------------ 项目级前置 */

/** 生成设定并直接入库；返回结构化设定文本（同时写回 project.world）。 */
export async function runSetting(opts: PipelineOpts): Promise<StepResult> {
  const { project, providerId } = opts;
  if (!String(project.topic ?? "").trim()) {
    return { step: "setting", label: labelOf("setting"), ok: false, detail: "还没有选定选题，无法生成设定" };
  }
  opts.onProgress?.("生成设定（世界观 / 人物 / 道具 / 场景）");
  try {
    const r = await api.generate("setting", baseInputs(project), providerId);
    const payload = r.parsed;
    if (!payload) {
      return {
        step: "setting",
        label: labelOf("setting"),
        ok: false,
        detail: `模型没返回可解析的 JSON：${whyUnparsable(r)}。原始返回已填入下方文本框，可手工修改后点「设定入库」`,
        rawText: r.text,
      };
    }
    await api.upsert<Project>("project", { ...project, world: String(payload.world ?? r.text) });

    const exist = await api.list<Character>("character", "project_id", project.id);
    let chars = 0;
    for (const c of payload.characters ?? []) {
      if (!c?.name) continue;
      const old = exist.find((x) => String(x.name) === c.name);
      await api.upsert<Character>("character", {
        ...(old ?? {}),
        project_id: project.id,
        name: c.name,
        role: c.role ?? String(old?.role ?? ""),
        gender: String((c as { gender?: string }).gender ?? old?.gender ?? "").trim(),
        identity: c.identity ?? "",
        personality: c.personality ?? "",
        // 提示词由「造型定锚」（runCostume）按定稿剧本写，设定阶段一律不覆盖：
        // 之前这里是 `c.appearance ?? old`，设定里若给了空/走样描述会把已有的提示词冲掉。
        appearance: String(old?.appearance ?? ""),
        goal: c.goal ?? "",
      });
      chars += 1;
    }
    const props = (payload.props ?? []).filter((p) => p?.name);
    for (const p of props) {
      await api.save("prop", {
        project_id: project.id,
        name: p.name,
        appearance: p.desc ?? "",
        func_desc: p.function ?? "",
      });
    }
    const locs = (payload.locations ?? []).filter((l) => l?.name);
    for (const l of locs) {
      await api.save("location", {
        project_id: project.id,
        name: l.name,
        appearance: l.desc ?? "",
        atmosphere: l.atmosphere ?? "",
      });
    }
    return {
      step: "setting",
      label: labelOf("setting"),
      ok: true,
      detail: `${chars} 人物 / ${props.length} 道具 / ${locs.length} 场景已入库`,
      rawText: r.text,
      parsed: payload,
    };
  } catch (e) {
    return { step: "setting", label: labelOf("setting"), ok: false, detail: errText(e) };
  }
}

/* -------------------------------------------------- 项目级·造型定锚（costume） */

/**
 * 造型定锚（项目级 · 做一次）：**只看已定稿的剧本**，给每个角色写一段提示词
 * （职业 / 阶层 / 处境 → 穿着、材质、磨损、配饰），40-70 字，下游出图/拆镜逐字复用。
 *
 * 为什么必须等定稿：提示词一旦定了，参考图 / 定妆 / 分镜都按它走；剧本还在改的时候
 * 写提示词等于拿废稿定衣服，后面全要重做。所以前置校验是「至少一集 locked 且正文非空」。
 *
 * 只更新 `appearance`：`sheet_prompt` / `role` / `identity` / 参考图一律不动（那是别的步骤的产物）。
 */
export async function runCostume(
  opts: PipelineOpts & { episodes: Episode[]; allCharacters: Character[] },
): Promise<StepResult> {
  const { project, providerId, episodes } = opts;
  const locked = lockedEpisodes(episodes);
  if (locked.length === 0) {
    return {
      step: "costume",
      label: labelOf("costume"),
      ok: false,
      detail: "没有已定稿的剧本，不能定造型：去剧本页点『剧本定稿』",
    };
  }
  const characters = opts.allCharacters ?? [];
  if (characters.length === 0) {
    return {
      step: "costume",
      label: labelOf("costume"),
      ok: false,
      detail: "项目里还没有角色，先跑「设定入库」再定造型",
    };
  }
  opts.onProgress?.(`造型定锚（依据 ${locked.length} 集已定稿正文）`);
  try {
    const r = await api.generate(
      "costume",
      {
        ...baseInputs(project),
        characters: buildCostumeCharacters(characters),
        scripts: joinLockedScripts(episodes),
      },
      providerId,
    );
    const parsed = r.parsed;
    const rows = (parsed?.characters ?? []).filter((c) => String(c?.name ?? "").trim() && String(c?.appearance ?? "").trim());
    if (rows.length === 0) {
      return {
        step: "costume",
        label: labelOf("costume"),
        ok: false,
        detail: `模型没返回可用的提示词：${whyUnparsable(r)}`,
        rawText: r.text,
      };
    }
    let created = 0;
    for (const c of rows) {
      const name = String(c.name ?? "").trim();
      const old = characters.find((x) => String(x.name ?? "").trim() === name);
      await api.upsert<Character>("character", {
        ...(old ?? {}),
        project_id: project.id,
        name,
        // 只写提示词：sheet_prompt / role / identity / 参考图都是别的步骤的产物，这里不碰
        appearance: String(c.appearance ?? "").trim(),
      });
      if (!old) created += 1;
    }
    return {
      step: "costume",
      label: labelOf("costume"),
      ok: true,
      detail: `${rows.length} 个角色提示词已入库（其中 ${created} 个是新增）`,
      rawText: r.text,
      parsed,
    };
  } catch (e) {
    return { step: "costume", label: labelOf("costume"), ok: false, detail: errText(e) };
  }
}

/** 模型原文的形态猜测：只用于把失败原因说清楚，不参与解析。 */
function guessPlanShape(text: string): string {
  const hasPipe = /[|｜]/.test(text);
  const hasFence = /```/.test(text);
  if (hasFence && hasPipe) return "模型把规划包在代码块里，且用了表格/竖线";
  if (hasPipe) return "模型输出为表格/全角竖线，容错层也没能切出集号";
  if (/第\s*[0-9]+\s*[集话回]/.test(text)) return "模型写了「第N集」但没给出可切分的分隔符（缺竖线/冒号）";
  return "模型输出不是可识别的分集格式（既没有竖线，也不是「第N集 …」开头）";
}

/**
 * 把解析出的规划落库：同号视为更新（只补标题与空大纲，不覆盖已有正文）。
 * 建集入口只有这一条落库路径，预览与一键生成共用。
 */
export async function persistPlanRows(
  project: Project,
  rows: PlanRow[],
  episodes: Episode[],
): Promise<{ created: number; updated: number }> {
  let created = 0;
  let updated = 0;
  for (const row of rows) {
    const exist = episodes.find((e) => Number(e.index_no) === row.index);
    const outlineText = exist?.outline
      ? String(exist.outline)
      : `【本集剧情】${row.plot}\n【结尾钩子】${row.hook}`;
    await api.upsert<Episode>("episode", {
      ...(exist ?? {}),
      project_id: project.id,
      index_no: row.index,
      title: row.title || `第${row.index}集`,
      outline: outlineText,
      status: String(exist?.script ?? "").trim() ? "scripted" : String(exist?.status ?? "planned"),
    });
    if (exist) updated += 1;
    else created += 1;
  }
  return { created, updated };
}

/** 生成整季分集规划并建集；解析失败或校验不通过时把原文回传给页面手改。 */
export async function runPlan(opts: PipelineOpts & { episodes: Episode[] }): Promise<StepResult> {
  const { project, providerId, episodes } = opts;
  if (!String(project.topic ?? "").trim()) {
    return { step: "plan", label: labelOf("plan"), ok: false, detail: "还没有选定选题，无法生成分集规划" };
  }
  opts.onProgress?.("生成整季分集规划");
  try {
    const r = await api.generate(
      "plan",
      { ...baseInputs(project), episode_count: Math.max(1, Math.min(60, opts.episodeCount ?? 12)) },
      providerId,
    );
    const parsed = parsePlanDetailed(r.text);
    if (parsed.rows.length === 0) {
      const rawPath = await api.dumpRaw("plan", r.text);
      return {
        step: "plan",
        label: labelOf("plan"),
        ok: false,
        detail: `解析失败：${guessPlanShape(r.text)}（原始 ${parsed.rawLineCount} 行，跳过 ${parsed.skipped.length} 行）。原文已填入下方文本框可手改${rawPath ? `，也已存至 ${rawPath}` : ""}`,
        rawText: r.text,
      };
    }
    const issues = validatePlanRows(parsed.rows, episodes);
    if (issues.length > 0) {
      const rawPath = await api.dumpRaw("plan_conflict", r.text);
      const head = issues.slice(0, 3).map((i) => i.message).join("；");
      return {
        step: "plan",
        label: labelOf("plan"),
        ok: false,
        detail: `解析出 ${parsed.rows.length} 集，但建集校验未通过：${head}${issues.length > 3 ? ` 等 ${issues.length} 个问题` : ""}。原文已填入下方可手改${rawPath ? `，也已存至 ${rawPath}` : ""}`,
        rawText: r.text,
      };
    }
    const { created, updated } = await persistPlanRows(project, parsed.rows, episodes);
    return {
      step: "plan",
      label: labelOf("plan"),
      ok: true,
      detail: `${describePlanFormat(parsed)}；新建 ${created} 集，更新 ${updated} 集`,
      rawText: r.text,
    };
  } catch (e) {
    return { step: "plan", label: labelOf("plan"), ok: false, detail: errText(e) };
  }
}
