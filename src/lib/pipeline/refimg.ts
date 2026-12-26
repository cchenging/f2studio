import { api, type Character, type Episode, type LlmResult, type Project, type SettingPayload, type Shot } from "../api";
import { TABLE_OF, errText, labelOf } from "./shared";
import type { GatePending, PipelineOpts, StepResult } from "./shared";

/* ------------------------------------------- 项目级参考图候选（refimg，幂等） */

/**
 * 参考图候选（项目级 · 做一次）：给角色 / 道具 / 场景批量出参考图，
 * **只写 `ref_images`（及照片表），不设为参考图**——定妆必须人工确认（见 runDressGate）。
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
      else pending.push({ id: String(c.id ?? ""), name, reason: "未采用参考图" });
      if (c.prompt_ready === false) noAnchor.push(name);
    }
    const unbound = (g.unbound_shots ?? []).length;
    const passed = pending.length === 0;
    const anchorNote = noAnchor.length
      ? `；另有 ${noAnchor.length} 个角色缺提示词（${noAnchor.slice(0, 5).join("、")}），不影响门控但出的图会漂`
      : "";
    const unboundNote = unbound ? `；${unbound} 个镜头未绑定角色（门控对这些镜头无从判定）` : "";
    const detail = passed
      ? `已采用参考图 ${confirmed}/${chars.length}，直接通过${anchorNote}${unboundNote}`
      : `参考图未确认：${pending
          .slice(0, 6)
          .map((p) => p.name)
          .join("、")}${pending.length > 6 ? ` 等 ${pending.length} 个` : ""} 还没有参考图（依据 casting_ref 或照片表 adopted=1）。已停在分镜前：去「资产 · 角色」出三视图并「设为参考图」，或在分镜页镜头卡的「定妆」抽屉里完成，再点继续即可从此步续跑（已有大纲 / 正文不会重跑）${unboundNote}`;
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
