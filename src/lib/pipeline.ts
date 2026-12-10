/**
 * 一键批量流水线：把「设定 → 分集规划 → 参考图候选 → 每集大纲/正文 → 定妆门控 → 分镜/出图/生视频」
 * 串成一条可中止、可观察进度的执行链。
 *
 * rev.3（施工计划 T0-1）顺序：
 *   setting → plan → refimg → outline → script → dress → shots → images → videos
 *
 * 设计约束：
 * - 每一步都复用页面里已有的同一个 API 与同一套拆镜规则，不另造第二套实现；
 * - 文本阶段失败即中止该集后续步骤（后一步依赖前一步产物）；
 * - 出图/生视频失败只记数不中断，避免单镜头把整批拖死；
 * - **`refimg` 失败只记数不阻断**（没配图像通道的机器也要能跑大纲），
 *   但 **`dress` 门控失败必须停在 `shots` 之前**（这是有意的例外：定妆没确认就出图等于白烧钱）；
 * - 续跑语义：已有产物默认跳过（不覆盖），只有显式列进 `redo` 的步骤才重算；
 * - shouldStop 在每个镜头、每一集之间检查，保证「中止」真的能停下来。
 */
import { api, type Character, type Episode, type LlmResult, type Project, type SettingPayload, type Shot } from "./api";
import type { Scope } from "./scope";
import {
  describePlanFormat,
  llmShotsToRows,
  parsePlanDetailed,
  splitScriptToShots,
  validatePlanRows,
  type PlanRow,
  type PreviewShot,
} from "./shots";

export type StepKey =
  | "setting"
  | "plan"
  | "refimg"
  | "outline"
  | "script"
  | "dress"
  | "shots"
  | "images"
  | "videos";

/**
 * 流水线步骤表（顺序即执行顺序）。scope 只能取 `Scope` 的三个值：
 * project（项目级·做一次）/ episode（剧集级·每集）/ gate（门控）。
 */
export const PIPELINE_STEPS: { key: StepKey; label: string; scope: Scope; desc: string }[] = [
  { key: "setting", label: "设定入库", scope: "project", desc: "生成世界观 / 人物 / 道具 / 场景并写入资产表（项目级，做一次）" },
  { key: "plan", label: "分集规划", scope: "project", desc: "生成整季规划并自动建集（已有集只补标题与空大纲）" },
  {
    key: "refimg",
    label: "参考图候选",
    scope: "project",
    desc: "给角色 / 道具 / 场景批量出参考图候选，只写 ref_images（幂等：已有图的不动），不设为定妆",
  },
  { key: "outline", label: "分集大纲", scope: "episode", desc: "逐集生成 8-14 个节拍" },
  { key: "script", label: "剧本正文", scope: "episode", desc: "逐集生成 800-1200 字正文" },
  {
    key: "dress",
    label: "定妆门控",
    scope: "gate",
    desc: "进分镜前检查本集关联角色是否都已定妆（依据 casting_ref 或照片表 adopted=1，不看 ref_images）；未确认就停在分镜前",
  },
  { key: "shots", label: "分镜表", scope: "episode", desc: "模型拆镜，每镜带出图/生视频提示词（已有分镜默认不重建）" },
  { key: "images", label: "镜头出图", scope: "episode", desc: "给缺静帧的镜头按提示词出图" },
  { key: "videos", label: "镜头生视频", scope: "episode", desc: "给缺视频的镜头生视频，需 video 通道" },
];

/** 门控里一条「未定妆」明细 */
export interface GatePending {
  id: string;
  name: string;
  /** 人话原因（目前只有未定妆 / 角色已删除） */
  reason: string;
}

/**
 * 门控返回值形态（挂在 StepResult.gate 上，前端据此渲染「还差谁」）。
 * 判定依据固定为 `casting_ref 非空` 或 `asset_photos.adopted = 1` —— **绝不使用 ref_images**。
 */
export interface GateInfo {
  episode_id: string;
  episode_no: number;
  /** 全部关联角色都已定妆 → true */
  passed: boolean;
  /** 本集用到的角色数 */
  total: number;
  /** 已定妆（casting_ref 或 adopted=1）的角色数 */
  confirmed: number;
  /** 未绑定任何角色的镜头数（门控对这些镜头无从判定，不算失败） */
  unbound: number;
  /** 还差谁：给界面直接列名字用 */
  pending: GatePending[];
  /** 缺外观锚点的角色名（不影响门控判定，但会提示） */
  no_anchor: string[];
  /** 判定依据（写死，便于前端 tooltip 说明） */
  basis: "casting_ref|asset_photos.adopted";
}

export interface StepResult {
  step: StepKey;
  label: string;
  episodeNo?: number;
  ok: boolean;
  detail: string;
  /** 失败时的上游原始返回：供页面直接灌进文本框，让用户手改后重试，而不是重新生成一次 */
  rawText?: string;
  /** 设定阶段解析出来的结构化结果：页面据此直接渲染人物/道具/场景面板 */
  parsed?: SettingPayload;
  /** 定妆门控的明细（只有 step === "dress" 时存在） */
  gate?: GateInfo;
}

export interface PipelineOpts {
  project: Project;
  providerId?: string;
  steps: StepKey[];
  episodeCount?: number;
  onProgress?: (msg: string) => void;
  shouldStop?: () => boolean;
  /**
   * 显式要求重做的步骤。默认空 = 续跑语义：
   * 已有大纲 / 正文 / 分镜的步骤一律跳过、不覆盖，从失败的那一步继续。
   */
  redo?: StepKey[];
}

/** 这一步是否被用户显式要求重做 */
function mustRedo(opts: PipelineOpts, step: StepKey): boolean {
  return (opts.redo ?? []).includes(step);
}

function errText(e: unknown): string {
  if (e instanceof Error) return e.message;
  const s = String(e ?? "");
  return s.replace(/^Error:\s*/, "").slice(0, 200) || "未知错误";
}

/**
 * 把「没返回可解析 JSON」拆成可执行的具体原因：
 * 是上游截断、还是只吐了思考过程、还是格式歪；并告知原始返回落在哪个文件。
 * 只给一句笼统提示，用户既不知道该改什么，也没法复盘。
 */
function whyUnparsable(r: LlmResult): string {
  const bits: string[] = [];
  if (r.parse_error) bits.push(String(r.parse_error));
  else if (r.finish_reason === "length") bits.push("上游在 max_tokens 处被截断，JSON 不完整");
  else if (r.from_reasoning) bits.push("模型只返回了思考过程，没有正文");
  else bits.push("返回内容不是可解析的 JSON");
  if (r.truncated && !bits.some((x) => x.includes("截断"))) bits.push("疑似被截断");
  if (r.retried) bits.push(`已自动纠正重试仍失败（共 ${r.attempts ?? 2} 次请求）`);
  if (r.raw_path) bits.push(`原始返回已存至 ${r.raw_path}`);
  return bits.join("；");
}

function labelOf(step: StepKey): string {
  return PIPELINE_STEPS.find((s) => s.key === step)?.label ?? step;
}

function baseInputs(project: Project) {
  return {
    project_title: String(project.title ?? "未命名项目"),
    genre: String(project.genre ?? ""),
    platform: String(project.platform ?? ""),
    brief: String(project.logline ?? ""),
    topic: String(project.topic ?? ""),
    setting: String(project.world ?? ""),
  };
}

const TABLE_OF: Record<"character" | "prop" | "location", string> = {
  character: "character",
  prop: "prop",
  location: "location",
};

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
        identity: c.identity ?? "",
        personality: c.personality ?? "",
        appearance: c.appearance ?? String(old?.appearance ?? ""),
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

/* -------------------------------------------------------------- 单集执行 */

export async function runEpisode(opts: PipelineOpts & { episode: Episode }): Promise<StepResult[]> {
  const { project, episode, providerId, steps, shouldStop, onProgress } = opts;
  const epNo = Number(episode.index_no);
  const results: StepResult[] = [];
  const halt = () => shouldStop?.() === true;
  const push = (step: StepKey, ok: boolean, detail: string) =>
    results.push({ step, label: labelOf(step), episodeNo: epNo, ok, detail });

  let outline = String(episode.outline ?? "");
  let script = String(episode.script ?? "");

  if (steps.includes("outline")) {
    if (halt()) return results;
    const existingOutline = String(episode.outline ?? "").trim();
    if (existingOutline && !mustRedo(opts, "outline")) {
      // 续跑语义：已有大纲不覆盖，直接从下一步继续（用户要重算需显式勾「重做已完成步骤」）
      push("outline", true, `已有大纲（${existingOutline.length} 字），跳过（续跑）`);
    } else {
    onProgress?.(`第${epNo}集 · 生成大纲`);
    try {
      const r = await api.generate(
        "outline",
        { ...baseInputs(project), ep_index: epNo, episode_title: String(episode.title ?? ""), outline },
        providerId,
      );
      outline = r.text;
      await api.upsert<Episode>("episode", {
        ...episode,
        outline,
        title: String(episode.title ?? `第${epNo}集`),
        status: script.trim() ? "scripted" : "outlined",
      });
      push("outline", true, `${outline.length} 字`);
    } catch (e) {
      push("outline", false, errText(e));
      return results;
    }
    }
  }

  if (steps.includes("script")) {
    if (halt()) return results;
    if (!outline.trim()) {
      push("script", false, "没有大纲，跳过正文");
      return results;
    }
    const existingScript = String(episode.script ?? "").trim();
    if (existingScript && !mustRedo(opts, "script")) {
      push("script", true, `已有正文（${existingScript.replace(/\s/g, "").length} 字），跳过（续跑）`);
    } else {
    onProgress?.(`第${epNo}集 · 生成正文`);
    try {
      const r = await api.generate(
        "script",
        { ...baseInputs(project), ep_index: epNo, episode_title: String(episode.title ?? ""), outline },
        providerId,
      );
      script = r.text;
      await api.upsert<Episode>("episode", {
        ...episode,
        outline,
        script,
        title: String(episode.title ?? `第${epNo}集`),
        status: "scripted",
      });
      push("script", true, `${script.replace(/\s/g, "").length} 字`);
    } catch (e) {
      push("script", false, errText(e));
      return results;
    }
    }
  }

  // ---- 定妆门控：**任何一集进 shots 之前**都要过（勾没勾 dress 都一样）----
  // 边界 1：不满足就停在本集 shots 之前，不自动继续；边界 2：不要求从第 1 集开始。
  if (steps.includes("dress") || steps.includes("shots")) {
    if (halt()) return results;
    const gateRes = await runDressGate({ ...opts, episode });
    results.push(gateRes);
    if (!gateRes.ok) {
      // dress 失败必须停（有意例外：定妆没确认就出图等于白花钱）
      onProgress?.(`第${epNo}集 · 定妆未确认，已停在分镜前`);
      return results;
    }
  }

  if (steps.includes("shots")) {
    if (halt()) return results;
    if (!script.trim()) {
      push("shots", false, "没有正文，跳过拆镜");
      return results;
    }
    onProgress?.(`第${epNo}集 · 拆分镜`);
    try {
      // 续跑语义先判定：已有分镜就**不重建、也不再调模型**（重建会删旧行、产物变孤儿）
      const old = await api.list<Shot>("shot", "episode_id", episode.id);
      if (old.length > 0 && !mustRedo(opts, "shots")) {
        push("shots", true, `已有 ${old.length} 镜，跳过重建（续跑）`);
        return results;
      }
      let known = new Set<string>();
      let charDesc = "";
      try {
        const chars = await api.list<Character>("character", "project_id", project.id);
        known = new Set(chars.map((c) => String(c.name ?? "")).filter(Boolean));
        charDesc = chars
          .map((c) =>
            [
              String(c.name ?? ""),
              String(c.role ?? ""),
              String(c.identity ?? ""),
              String(c.appearance ?? ""),
              String(c.personality ?? ""),
            ]
              .map((x) => x.trim())
              .filter(Boolean)
              .join("｜"),
          )
          .filter(Boolean)
          .join("\n");
      } catch {
        known = new Set<string>();
      }

      // 分镜优先让模型拆：每镜要带出图/生视频两段详细提示词，本地规则拼不出来。
      let rows: PreviewShot[] = [];
      let source = "";
      let warn = "";
      try {
        const r = await api.generate(
          "shot",
          {
            ...baseInputs(project),
            ep_index: epNo,
            episode_title: String(episode.title ?? ""),
            script,
            style: String(project.style_prompt ?? ""),
            characters: charDesc,
          },
          providerId,
        );
        rows = llmShotsToRows(r.shots ?? [], String(project.style_prompt ?? ""));
        source = `模型 ${rows.length} 镜`;
      } catch (e) {
        warn = `模型拆镜失败（${errText(e)}），已回落本地规则`;
      }
      if (rows.length === 0) {
        rows = splitScriptToShots(script, String(project.style_prompt ?? ""), known);
        if (warn) source = `本地规则兜底 ${rows.length} 镜`;
        else source = rows.length > 0 ? `本地规则（模型未返回结构）${rows.length} 镜` : "";
      }
      if (rows.length === 0) {
        push("shots", false, "模型与本地规则都没拆出镜头");
        return results;
      }
      for (const s of old) {
        await api.remove("shot", s.id);
      }
      for (const r of rows) {
        await api.upsert<Shot>("shot", {
          episode_id: episode.id,
          index_no: r.index_no,
          description: r.description,
          dialogue: r.dialogue,
          duration_sec: r.duration_sec,
          shot_size: r.shot_size,
          camera: r.camera,
          // 镜头字段化（P7-1）：流水线重拆也把结构化字段写进去，否则批量跑完这集又退回「只有一段画面描述」
          camera_position: r.camera_position,
          action: r.action,
          emotion: r.emotion,
          lighting: r.lighting,
          scene_note: r.scene_note,
          cast_state: r.cast_state,
          prompt: r.prompt,
          video_prompt: r.video_prompt,
          prompt_auto: r.prompt_auto,
          video_prompt_auto: r.video_prompt_auto,
          status: "draft",
        });
      }
      push("shots", true, `${rows.length} 个镜头（${source}）${warn ? ` · ${warn}` : ""}`);
    } catch (e) {
      push("shots", false, errText(e));
      return results;
    }
  }

  if (steps.includes("images")) {
    onProgress?.(`第${epNo}集 · 批量出图`);
    try {
      const shots = (await api.list<Shot>("shot", "episode_id", episode.id)).filter((s) => !s.image_path);
      if (shots.length === 0) {
        push("images", true, "没有缺图的镜头");
      } else {
        let ok = 0;
        let fail = 0;
        let firstErr = "";
        for (const s of shots) {
          if (halt()) {
            push("images", false, `已中止，完成 ${ok}/${shots.length}`);
            return results;
          }
          try {
            await api.imageGenerate(s.id);
            ok += 1;
          } catch (e) {
            fail += 1;
            if (!firstErr) firstErr = `镜头${s.index_no}：${errText(e)}`;
          }
        }
        push("images", fail === 0, `成功 ${ok}/${shots.length}${fail ? `，失败 ${fail}（${firstErr}）` : ""}`);
      }
    } catch (e) {
      push("images", false, errText(e));
    }
  }

  if (steps.includes("videos")) {
    onProgress?.(`第${epNo}集 · 批量生视频`);
    try {
      const shots = (await api.list<Shot>("shot", "episode_id", episode.id)).filter((s) => !s.video_path);
      if (shots.length === 0) {
        push("videos", true, "没有缺视频的镜头");
      } else {
        let ok = 0;
        let fail = 0;
        let firstErr = "";
        for (const s of shots) {
          if (halt()) {
            push("videos", false, `已中止，完成 ${ok}/${shots.length}`);
            return results;
          }
          try {
            await api.videoGenerate(s.id);
            ok += 1;
          } catch (e) {
            fail += 1;
            if (!firstErr) firstErr = `镜头${s.index_no}：${errText(e)}`;
          }
        }
        push("videos", fail === 0, `成功 ${ok}/${shots.length}${fail ? `，失败 ${fail}（${firstErr}）` : ""}`);
      }
    } catch (e) {
      push("videos", false, errText(e));
    }
  }

  return results;
}

/* ------------------------------------------- 项目级参考图候选（refimg，幂等） */

/**
 * 参考图候选（项目级 · 做一次）：给角色 / 道具 / 场景批量出参考图，
 * **只写 `ref_images`（及照片表），不设为定妆**——定妆必须人工确认（见 runDressGate）。
 *
 * 幂等语义（保持不变）：只补 `ref_images` 为空的资产，已有图的一个不动；重出必须显式去资产页点重出。
 * 失败策略：图像失败只记数，**不中断流水线**（没配图像通道的机器连大纲都跑不了才是真问题）。
 */
export async function runRefimg(opts: PipelineOpts): Promise<StepResult[]> {
  const { project, onProgress, shouldStop } = opts;
  const out: StepResult[] = [];
  const tables: ("character" | "prop" | "location")[] = ["character", "prop", "location"];
  const NAMES: Record<string, string> = { character: "角色", prop: "道具", location: "场景" };

  for (const t of tables) {
    if (shouldStop?.()) break;
    onProgress?.(`批量出${NAMES[t]}参考图候选`);
    try {
      const rows = await api.list<{ id: string; name?: string; ref_images?: string | null }>(TABLE_OF[t], "project_id", project.id);
      const targets = rows.filter((r) => !String(r.ref_images ?? "").trim());
      if (targets.length === 0) {
        out.push({ step: "refimg", label: labelOf("refimg"), ok: true, detail: `${NAMES[t]}：都有参考图` });
        continue;
      }
      let ok = 0;
      let fail = 0;
      let firstErr = "";
      for (const r of targets) {
        if (shouldStop?.()) break;
        try {
          await api.assetImageGenerate(TABLE_OF[t], r.id);
          ok += 1;
        } catch (e) {
          fail += 1;
          if (!firstErr) firstErr = `${r.name ?? r.id}：${errText(e)}`;
        }
      }
      out.push({
        step: "refimg",
        label: labelOf("refimg"),
        ok: fail === 0,
        detail: `${NAMES[t]} 成功 ${ok}/${targets.length}${fail ? `，失败 ${fail}（${firstErr}）` : ""}`,
      });
    } catch (e) {
      out.push({ step: "refimg", label: labelOf("refimg"), ok: false, detail: `${NAMES[t]}：${errText(e)}` });
    }
  }
  return out;
}

/** 兼容旧名字：`runAssets` 就是现在的 `runRefimg`（语义仍是「只补 ref_images 为空」） */
export const runAssets = runRefimg;

/* -------------------------------------------------------------- 定妆门控（gate） */

/**
 * 定妆门控（人工确认，不自动通过）。
 *
 * 判定口径（施工计划 §0.1）：以 `casting_ref` 非空 **或** 照片表 `adopted = 1` 为准，
 * **绝不使用 `ref_images`**（那是候选图，不代表用户选过）。复用的只读接口与
 * 分镜页门禁完全相同：`episode_asset_readiness`（后端 `assets::readiness`，
 * 照片表为空时才回退读 `casting_ref`）。
 *
 * 通过 → 直接放行，不再询问；不通过 → 调用方必须停在该集 `shots` 之前。
 */
export async function runDressGate(opts: PipelineOpts & { episode: Episode }): Promise<StepResult> {
  const epNo = Number(opts.episode.index_no);
  opts.onProgress?.(`第${epNo}集 · 定妆门控检查`);
  try {
    const g = await api.episodeAssetReadiness(String(opts.episode.id));
    const chars = g.characters ?? [];
    const pending: GatePending[] = [];
    const noAnchor: string[] = [];
    let confirmed = 0;
    for (const c of chars) {
      const name = String(c.name ?? "").trim() || String(c.id ?? "");
      // casting_adopted 已经包含「照片表 adopted=1 或为空时回退 casting_ref」两种来源
      if (c.casting_adopted === true) confirmed += 1;
      else pending.push({ id: String(c.id ?? ""), name, reason: "未定妆" });
      if (c.prompt_ready === false) noAnchor.push(name);
    }
    const unbound = (g.unbound_shots ?? []).length;
    const passed = pending.length === 0;
    const anchorNote = noAnchor.length
      ? `；另有 ${noAnchor.length} 个角色缺外观锚点（${noAnchor.slice(0, 5).join("、")}），不影响门控但出的图会漂`
      : "";
    const unboundNote = unbound ? `；${unbound} 个镜头未绑定角色（门控对这些镜头无从判定）` : "";
    const detail = passed
      ? `已定妆 ${confirmed}/${chars.length}，直接通过${anchorNote}${unboundNote}`
      : `定妆未确认：${pending
          .slice(0, 6)
          .map((p) => p.name)
          .join("、")}${pending.length > 6 ? ` 等 ${pending.length} 个` : ""} 还没有定妆照（依据 casting_ref 或照片表 adopted=1）。已停在分镜前：去「资产 · 角色」出三视图并「设为定妆」，或在分镜页镜头卡的「定妆」抽屉里完成，再点继续即可从此步续跑（已有大纲 / 正文不会重跑）${unboundNote}`;
    return {
      step: "dress",
      label: labelOf("dress"),
      episodeNo: epNo,
      ok: passed,
      detail,
      gate: {
        episode_id: String(opts.episode.id),
        episode_no: epNo,
        passed,
        total: chars.length,
        confirmed,
        unbound,
        pending,
        no_anchor: noAnchor,
        basis: "casting_ref|asset_photos.adopted",
      },
    };
  } catch (e) {
    return {
      step: "dress",
      label: labelOf("dress"),
      episodeNo: epNo,
      ok: false,
      detail: `门控检查失败（拿不到本集就绪度）：${errText(e)}`,
    };
  }
}

/* -------------------------------------------------------------- 整项目执行 */

export async function runProject(
  opts: PipelineOpts & {
    episodes: Episode[];
    onEpisodeDone?: (done: number, total: number) => void;
  },
): Promise<StepResult[]> {
  const { steps, shouldStop, onProgress } = opts;
  const results: StepResult[] = [];

  if (steps.includes("setting")) {
    const r = await runSetting(opts);
    results.push(r);
    if (!r.ok) return results;
  }

  let episodes = [...opts.episodes].sort((a, b) => Number(a.index_no) - Number(b.index_no));

  if (steps.includes("plan")) {
    const r = await runPlan({ ...opts, episodes });
    results.push(r);
    if (!r.ok) return results;
    episodes = (await api.list<Episode>("episode", "project_id", opts.project.id)).sort(
      (a, b) => Number(a.index_no) - Number(b.index_no),
    );
  }

  // ---- 参考图候选（项目级·做一次）：plan 之后、每集循环之前 ----
  // 边界 3：只勾了 dress 没勾 refimg → 先自动补跑一次 refimg（失败只记数，不阻断门控）
  const needRefimg = steps.includes("refimg") || steps.includes("dress");
  if (needRefimg && !shouldStop?.()) {
    if (!steps.includes("refimg") && steps.includes("dress")) {
      onProgress?.("只勾了定妆门控：先自动补跑一次参考图候选（失败不阻断）");
    }
    // refimg 的失败只记数：把结果 push 进去但不看 ok，继续往下走
    results.push(...(await runRefimg(opts)));
  }

  const perEpisode: StepKey[] = ["outline", "script", "dress", "shots", "images", "videos"];
  const wanted = steps.filter((s) => perEpisode.includes(s));
  const total = episodes.length;
  let consecutiveFail = 0;

  for (let i = 0; i < episodes.length; i += 1) {
    if (shouldStop?.()) {
      onProgress?.("已中止");
      break;
    }
    onProgress?.(`第${Number(episodes[i].index_no)}集 · 开始（${i + 1}/${total}）`);
    const r = await runEpisode({ ...opts, episode: episodes[i] });
    results.push(...r);
    opts.onEpisodeDone?.(i + 1, total);

    // 门控失败必须整体停下（§0.1 边界 1：不自动继续）。补完定妆后重跑即从此步续跑。
    if (r.some((x) => x.step === "dress" && !x.ok)) {
      onProgress?.(`第${Number(episodes[i].index_no)}集 · 定妆未确认，已停止（补完定妆后重跑会从这一步续跑）`);
      break;
    }

    if (wanted.length > 0) {
      const failedAll = r.length > 0 && r.every((x) => !x.ok);
      consecutiveFail = failedAll ? consecutiveFail + 1 : 0;
      // 连续两集全挂，基本可以判定通道或内容有问题，继续跑只是烧钱
      if (consecutiveFail >= 2) {
        onProgress?.("连续两集全部失败，已停止");
        break;
      }
    }
  }

  return results;
}

export function summarize(results: StepResult[]): string {
  if (results.length === 0) return "没有执行任何步骤";
  const ok = results.filter((r) => r.ok).length;
  const fail = results.length - ok;
  return `共 ${results.length} 步，成功 ${ok}，失败 ${fail}`;
}