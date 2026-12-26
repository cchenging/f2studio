import { useState } from "react";
import { api } from "../../lib/api";
import type { AssetPhoto, Character, Shot, ShotRefPreview } from "../../lib/api";
import { toast } from "../../components/ui";
import { parseCharacterIds } from "../../lib/characterBinding";
import {
  lookFromCharacter,
  lookGate,
  lookGaps,
  lookToAnchor,
  normalizeLookObject,
  stringifyLook,
} from "../../lib/look";
import type { CastAggRow, UseCastPanelDeps } from "./useCastPanelTypes";
import type { CastPanelCore } from "./castPanelCore";

/** 定妆动作：三视图 / 补参考图 / 设为主参考图 / 提示词重写与保存 / 门禁清单就地改 */
export function useCastPanelActions(deps: UseCastPanelDeps, core: CastPanelCore) {
  const { shots, gate, project, load, setGateNonce } = deps;
  const { setCastErr, setCastNote, loadCastAgg } = core;

  const [castPhotos, setCastPhotos] = useState<Record<string, AssetPhoto[]>>({});
  /** 正在跑的动作：sheet:<charId> / adopt:<charId> / image:<charId> / anchor:<charId> */
  const [castAct, setCastAct] = useState("");
  /** 每个角色当前选中的照片路径（点缩略图选，再点「设为参考图」） */
  const [castPick, setCastPick] = useState<Record<string, string>>({});
  /** 每个角色正在编辑的提示词文本 */
  const [castAnchor, setCastAnchor] = useState<Record<string, string>>({});
  /** 参考集预览（与出图同口径） */
  const [refPrev, setRefPrev] = useState<ShotRefPreview | null>(null);
  /** 门禁清单里就地编辑提示词 */
  const [gateAnchorEdit, setGateAnchorEdit] = useState<{ id: string; name: string; text: string } | null>(null);

async function ensureSheetPlan(c: { id: string; name: string; anchor: string }, projectId: string) {
  const rows = projectId ? await api.list<Character>("character", "project_id", projectId) : [];
  const row = rows.find((r) => String(r.id) === String(c.id));
  let usable = false;
  try {
    const v = JSON.parse(String(row?.views_json ?? "") || "[]");
    usable = Array.isArray(v) && v.some((x) => String((x as { prompt?: string })?.prompt ?? "").trim());
  } catch {
    usable = false;
  }
  if (usable) return;
  const res = await api.generate("asset", {
    project_title: project?.title ?? "",
    genre: project?.genre ?? "",
    platform: project?.platform ?? "",
    style: project?.style_prompt ?? "",
    world: project?.world ?? "",
    asset_kind: "character",
    asset_name: c.name,
    asset_desc: "",
    shot_refs: shots
      .map((sh) => [String(sh.description ?? ""), String(sh.dialogue ?? "")].filter(Boolean).join(" "))
      .filter(Boolean)
      .join("\n"),
  });
  const sheet = res.asset_sheet;
  if (!sheet || !Array.isArray(sheet.views) || sheet.views.length === 0) {
    throw new Error("模型没有返回可用的视角提示词，可再点一次「出三视图」，或到资产页手写视角");
  }
  // G-17 缺项即阻断：模型回传的 look 6 项必填缺任何一项都不许写库
  const look = normalizeLookObject(sheet.look);
  const gaps = lookGaps(look);
  const invalid = String(sheet.invalid_reason ?? "").trim();
  if (invalid || gaps.length > 0) {
    throw new Error(
      invalid ||
        (gaps.length > 0
          ? `造型 6 项必填未齐（缺 ${gaps.join("、")}），本次结果已阻断、未落库`
          : "造型结构缺失，本次结果已阻断"),
    );
  }
  const anchor = lookToAnchor(look);
  await api.upsert<Character>("character", {
    id: c.id,
    look_json: stringifyLook(look),
    sheet_prompt: anchor,
    appearance: anchor,
    gender: look.gender || "",
    views_json: JSON.stringify(sheet.views),
  } as Partial<Character>);
}

const castProjectId = () => String(gate?.project_id ?? project?.id ?? "");

/** 操作①出三视图 */
async function castSheet(c: CastAggRow) {
  if (castAct) return;
  setCastAct(`sheet:${c.id}`);
  setCastErr("");
  setCastNote("");
  try {
    await ensureSheetPlan(c, castProjectId());
    const r = await api.assetSheetGenerate("character", c.id);
    setCastNote(
      `「${c.name}」三视图：成功 ${r.done}/${r.total}${r.done < r.total && r.error ? ` · 首个失败：${r.error}` : ""}`,
    );
    await Promise.all([loadCastAgg(c.id), load()]);
  } catch (e) {
    setCastErr(`「${c.name}」出三视图失败：${String(e)}`);
  } finally {
    setCastAct("");
  }
}

/** 操作②设为参考图（照片表 adopted=1，角色级、与镜头无关） */
async function castAdopt(c: CastAggRow) {
  if (castAct) return;
  const photos = castPhotos[c.id] ?? [];
  const picked =
    castPick[c.id] ||
    c.adopted_path ||
    String(photos.find((p) => Number(p.adopted ?? 0) === 1)?.path ?? "") ||
    String(photos[0]?.path ?? "");
  if (!picked) {
    setCastErr(`「${c.name}」还没有可选照片：先点「出三视图」或「补参考图」`);
    return;
  }
  setCastAct(`adopt:${c.id}`);
  setCastErr("");
  setCastNote("");
  try {
    await api.assetPhotoAdopt("character", c.id, { path: picked, projectId: castProjectId() });
    setCastNote(`已把「${c.name}」的这张照片设为参考图（旧参考图自动让位，全项目生效）`);
    await Promise.all([loadCastAgg(c.id), load()]);
  } catch (e) {
    setCastErr(`「${c.name}」设参考图失败：${String(e)}`);
  } finally {
    setCastAct("");
  }
}

/** 操作③补一张参考图（资产单视角出图，结果进照片表） */
async function castExtraImage(c: CastAggRow) {
  if (castAct) return;
  // G-17 缺项即阻断：造型 6 项必填不齐不出参考图
  const ch = deps.chars.find((x) => String(x.id) === String(c.id)) ?? null;
  const gate = lookGate(lookFromCharacter(ch));
  if (!gate.ok) {
    setCastErr(gate.message);
    return;
  }
  setCastAct(`image:${c.id}`);
  setCastErr("");
  setCastNote("");
  try {
    await api.assetImageGenerate("character", c.id);
    setCastNote(`已给「${c.name}」补出一张参考图（进照片墙，可直接采用为参考图）`);
    await Promise.all([loadCastAgg(c.id), load()]);
  } catch (e) {
    setCastErr(`「${c.name}」补参考图失败：${String(e)}`);
  } finally {
    setCastAct("");
  }
}

/** 操作④补提示词（AI） */
async function castAnchorAI(c: CastAggRow) {
  if (castAct) return;
  setCastAct(`anchor:${c.id}`);
  setCastErr("");
  setCastNote("");
  try {
    const res = await api.generate("asset", {
      project_title: project?.title ?? "",
      genre: project?.genre ?? "",
      platform: project?.platform ?? "",
      style: project?.style_prompt ?? "",
      world: project?.world ?? "",
      asset_kind: "character",
      asset_name: c.name,
      asset_desc: "",
      shot_refs: shots
        .map((sh) => [String(sh.description ?? ""), String(sh.dialogue ?? "")].filter(Boolean).join(" "))
        .filter(Boolean)
        .join("\n"),
    });
    // G-17 缺项即阻断：模型回传的 look 6 项必填不齐不落库（不写锚点、不覆盖旧值）
    const sheet = res.asset_sheet;
    const look = normalizeLookObject(sheet?.look);
    const gaps = lookGaps(look);
    const invalid = String(sheet?.invalid_reason ?? "").trim();
    const modelAnchor = String(sheet?.anchor ?? "").trim();
    if (invalid || gaps.length > 0 || !modelAnchor) {
      throw new Error(
        invalid ||
          (gaps.length > 0
            ? `造型 6 项必填未齐（缺 ${gaps.join("、")}），本次结果已阻断、未落库`
            : "模型没有返回提示词，可手写后点「保存提示词」"),
      );
    }
    const anchor = lookToAnchor(look);
    await api.upsert<Character>("character", {
      id: c.id,
      look_json: stringifyLook(look),
      sheet_prompt: anchor,
      appearance: anchor,
      gender: look.gender || "",
    } as Partial<Character>);
    setCastNote(`「${c.name}」IP 造型与提示词已更新（${anchor.length} 字）`);
    await Promise.all([loadCastAgg(c.id), load()]);
  } catch (e) {
    setCastErr(`「${c.name}」生成提示词失败：${String(e)}`);
  } finally {
    setCastAct("");
  }
}

/** 操作④补提示词（手写） */
async function castAnchorSave(c: CastAggRow) {
  if (castAct) return;
  const text = String(castAnchor[c.id] ?? "").trim();
  if (!text) {
    setCastErr(`「${c.name}」提示词不能为空`);
    return;
  }
  // G-17 缺项即阻断：造型 6 项必填不齐不许改锚点
  const ch = deps.chars.find((x) => String(x.id) === String(c.id)) ?? null;
  const gate = lookGate(lookFromCharacter(ch));
  if (!gate.ok) {
    setCastErr(gate.message);
    return;
  }
  setCastAct(`anchor:${c.id}`);
  setCastErr("");
  try {
    await api.upsert<Character>("character", { id: c.id, sheet_prompt: text } as Partial<Character>);
    setCastNote(`「${c.name}」提示词已保存（${text.length} 字）`);
    await Promise.all([loadCastAgg(c.id), load()]);
  } catch (e) {
    setCastErr(`「${c.name}」保存提示词失败：${String(e)}`);
  } finally {
    setCastAct("");
  }
}

/** 门禁清单里就地补提示词（写 character.sheet_prompt，与资产页同一字段） */
async function saveGateAnchor() {
  const ed = gateAnchorEdit;
  if (!ed) return;
  const text = ed.text.trim();
  if (!text) {
    toast({ text: "提示词不能为空", tone: "warn" });
    return;
  }
  const ch = deps.chars.find((x) => String(x.id) === String(ed.id)) ?? null;
  const gate = lookGate(lookFromCharacter(ch));
  if (!gate.ok) {
    toast({ text: gate.message, tone: "err" });
    return;
  }
  try {
    await api.upsert<Character>("character", { id: ed.id, sheet_prompt: text } as Partial<Character>);
    setGateAnchorEdit(null);
    setGateNonce((n) => n + 1);
    await load();
    toast({ text: `「${ed.name || ed.id}」提示词已保存（${text.length} 字）`, tone: "ok" });
  } catch (e) {
    toast({ text: `保存提示词失败：${String(e)}`, tone: "err" });
  }
}

/* ------------------------------------------------------------------ *
 * P7-5 本集生产向导：三段式（状态总览 / 按 steps 的待办 / 合成前检查）
 * ------------------------------------------------------------------ */

  return {
    castPhotos, setCastPhotos, castAct, setCastAct, castPick, setCastPick, castAnchor, setCastAnchor,
    refPrev, setRefPrev, gateAnchorEdit, setGateAnchorEdit,
    ensureSheetPlan, castProjectId, castSheet, castAdopt, castExtraImage, castAnchorAI, castAnchorSave, saveGateAnchor,
  };
}

export type CastPanelActions = ReturnType<typeof useCastPanelActions>;
