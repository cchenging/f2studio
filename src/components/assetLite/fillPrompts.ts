import { api } from "../../lib/api";
import { errText, type LiteKind, type LiteRow } from "./shared";

/** 逐条问模型要「提示词」的结果：ok/fail 计数、逐条失败原因、本次真正写入的值 */
export interface FillResult {
  ok: number;
  fail: number;
  reasons: string[];
  filled: Record<string, string>;
}

interface FillPromptsOpts {
  kind: LiteKind;
  project: { world?: unknown; style_prompt?: unknown } | null | undefined;
  episode: { id?: unknown } | null | undefined;
  targets: LiteRow[];
  setProg: (s: string) => void;
}

export async function fillPromptsFor(opts: FillPromptsOpts): Promise<FillResult> {
  const { kind, project, episode, targets, setProg } = opts;
  let ok = 0;
  let fail = 0;
  /** 逐条失败原因（带条目名），用于汇总提示；不吞掉任何一条 */
  const reasons: string[] = [];
  /** 本次真正写进去的提示词：用于把已打开的抽屉同步成新值 */
  const filled: Record<string, string> = {};
  const noteFail = (name: string, why: string) => {
    fail += 1;
    reasons.push(`${name || "未命名"}：${why}`);
  };
  let shots: { id: string; index_no: number; description?: string | null; dialogue?: string | null }[] = [];
  try {
    if (episode?.id) {
      shots = await api.list<{ id: string; index_no: number; description?: string | null; dialogue?: string | null }>(
        "shot",
        "episode_id",
        String(episode.id),
      );
    }
  } catch {
    shots = [];
  }
  const refsOf = (name: string) => {
    if (!shots.length || !name.trim()) return "";
    return shots
      .filter((x) => `${x.description ?? ""}${x.dialogue ?? ""}`.includes(name.trim()))
      .slice(0, 3)
      .map((x) => `镜${x.index_no}：${String(x.description ?? "").slice(0, 40)}`)
      .join("\n");
  };
  for (let i = 0; i < targets.length; i += 1) {
    setProg(`分析 ${i + 1}/${targets.length}`);
    try {
      const res = await api.generate("asset", {
        asset_kind: kind,
        asset_name: targets[i].name || "未命名",
        asset_desc: targets[i].desc || "（没有描述，请按名称补全合理外观）",
        world: String(project?.world ?? ""),
        // 项目画风必须传：不传后端会兜底成「电影感写实」，与用户选的画风对不上
        style: String(project?.style_prompt ?? ""),
        shot_refs: refsOf(targets[i].name),
      });
      const anchor = res.asset_sheet ? String(res.asset_sheet.anchor ?? "").trim() : "";
      const desc = res.asset_sheet ? String(res.asset_sheet.description ?? "").trim() : "";
      if (anchor) {
        const patch: Record<string, unknown> = { id: targets[i].id, sheet_prompt: anchor };
        const views = res.asset_sheet?.views ?? [];
        if (Array.isArray(views) && views.length > 0) patch.views_json = JSON.stringify(views);
        // 只在原描述为空时回填，绝不覆盖人工写过的
        if (desc && !targets[i].desc.trim()) {
          patch[kind === "location" ? "atmosphere" : "func_desc"] = desc;
        }
        await api.upsert<{ id: string; sheet_prompt?: string }>(kind, patch as { id: string; sheet_prompt?: string });
        ok += 1;
        filled[targets[i].id] = anchor;
      } else {
        // 无效值不写库：优先用后端给的原因，其次补一句「模型返回空」
        const invalid = String(res.asset_sheet?.invalid_reason ?? "").trim();
        noteFail(targets[i].name, invalid || "模型返回空内容");
      }
    } catch (e) {
      noteFail(targets[i].name, `接口报错：${errText(e, 60)}`);
    }
  }
  return { ok, fail, reasons, filled };
  }
