/**
 * 角色与场景 · 设定编辑类动作
 *
 * P3 拆分：只做代码移动。角色提示词落库、三视图增删改、补齐提示词、定妆计划与单张草稿，
 * 全部沿用原判断（是否已采用参考图只看 adopted_path / casting_ref）。
 */
import type { CastingState } from "./useCastingState";
import type { CastingDerived } from "./useCastingDerived";
import { SLOT_KEYS, VIEW_PLAN, errText, type CastRow } from "./shared";
import { imageSizeOf } from "./imageSettings";
import {
  lookGate,
  lookGaps,
  lookToAnchor,
  normalizeLookObject,
  stringifyLook,
  type Look,
} from "../../lib/look";
import { planCharacterSync, summarizePlan, type SyncChar } from "../../lib/characterSync";
import { baseInputs } from "../../lib/pipeline/shared";
import { api as apiClient } from "../../lib/api";
import { api, type AssetSheetResult, type AssetView, type Character, type Shot } from "../../lib/api";
import { confirmAction, toast, toastSticky } from "../../components/ui";
import { useState } from "react";

export function useCastingSheetActions(s: CastingState, d: CastingDerived) {
  const { anchor, castingBusy, episode, genSettings, load, planBusy, project, rows, setAnchor, setDraftAnchor, setPlanBusy, setSheetBusy,
     setViewBusy, setViews, shotTexts, viewBusy, views,
  } = s;
  const { current,
  } = d;

  async function persistSheet(r: CastRow, anchorText: string, list: AssetView[], look?: Look) {
    const patch: Partial<Character> = {
      id: r.id,
      sheet_prompt: anchorText,
      appearance: anchorText,
      views_json: JSON.stringify(list),
    };
    if (look) {
      patch.look_json = stringifyLook(look);
      if (look.gender) patch.gender = look.gender;
    }
    await api.upsertTracked<Character>(`character:${r.id}:sheet_prompt`, "character", patch);
  }

  /**
   * 按剧本重建角色表：拿已定稿正文让模型给一份角色清单，与库内角色做差集，
   * 预览确认后应用（新增 / 更新 / 归档 / 主角降级）。
   */
  async function syncFromScript() {
    if (!project) return;
    setSheetBusy(true);
    try {
      // 拼所有已定稿集的正文
      const eps = await apiClient.list<{ id: string; index_no?: number; script?: string }>("episode", "project_id", project.id);
      const scripts = (eps ?? [])
        .filter((e) => String(e.script ?? "").trim())
        .sort((a, b) => Number(a.index_no ?? 0) - Number(b.index_no ?? 0))
        .map((e) => `--- 第${Number(e.index_no ?? 0)}集 ---\n${String(e.script ?? "")}`)
        .join("\n\n");
      if (!scripts.trim()) {
        toastSticky({ tone: "warn", text: "还没有任何已定稿的剧本正文：先去「剧本创作」生成并保存，再回来更新角色表" });
        return;
      }
      const r = await api.generate("setting", { ...baseInputs(project), scripts }, undefined);
      const chars = ((r.parsed?.characters ?? []) as SyncChar[]).filter((c) => String(c?.name ?? "").trim());
      if (chars.length === 0) {
        toastSticky({ tone: "warn", text: "模型没有返回可用的角色清单，原文已保留，可重试一次" });
        return;
      }
      const plan = planCharacterSync(chars, rows);
      if (plan.create.length + plan.update.length + plan.archive.length === 0) {
        toast({ tone: "ok", text: "角色表与剧本一致，没有需要改的地方" });
        return;
      }
      const detail: string[] = [summarizePlan(plan)];
      if (plan.create.length) detail.push(`新增：${plan.create.map((c) => `${c.name}（${c.role}）`).join("、")}`);
      if (plan.update.length) detail.push(`更新：${plan.update.map((u) => u.name).join("、")}`);
      if (plan.archive.length) detail.push(`归档（不再出现在列表，可恢复）：${plan.archive.map((a) => a.name).join("、")}`);
      if (plan.conflicts.length) {
        detail.push(
          plan.conflicts.map((c) => `${c.role}只允许一个：留「${c.names[0]}」，其余降为配角`).join("；"),
        );
      }
      const ok = await confirmAction({
        title: "按剧本更新角色表？",
        desc: detail.join("\n\n"),
        confirmText: "应用",
      });
      if (!ok) return;
      const now = new Date().toISOString();
      for (const c of plan.create) {
        await api.upsert<Character>("character", {
          project_id: project.id,
          name: c.name,
          role: c.role ?? "配角",
          gender: c.gender ?? "",
          identity: c.identity ?? "",
          personality: c.personality ?? "",
          goal: c.goal ?? "",
        } as Partial<Character>);
      }
      for (const u of plan.update) {
        await api.upsert<Character>("character", { id: u.id, ...u.patch } as Partial<Character>);
      }
      for (const a of plan.archive) {
        await api.upsert<Character>("character", { id: a.id, deleted_at: now } as Partial<Character>);
      }
      await load();
      toast({ tone: "ok", text: summarizePlan(plan) });
    } catch (e) {
      toastSticky({ tone: "err", text: `按剧本更新角色失败：${errText(e)}` });
    } finally {
      setSheetBusy(false);
    }
  }

  /**
   * 保存结构化造型：写 look_json，同时把拼出的锚点写回 sheet_prompt / appearance。
   * 出图与生视频读的是 sheet_prompt，所以两者必须同步，不能只存 JSON。
   */
  async function saveLook(next: Look) {
    if (!current) return;
    const anchor = lookToAnchor(next);
    const gate = lookGate(next);
    try {
      if (!gate.ok) {
        // G-17 缺项即阻断：只存 look_json 草稿，不更新锚点（避免把不完整造型写成正式锚点）
        await api.upsert<Character>("character", {
          id: current.id,
          look_json: stringifyLook(next),
          ...(next.gender ? { gender: next.gender } : {}),
        } as Partial<Character>);
        await load();
        return;
      }
      await api.upsert<Character>("character", {
        id: current.id,
        look_json: stringifyLook(next),
        sheet_prompt: anchor,
        appearance: anchor,
        ...(next.gender ? { gender: next.gender } : {}),
      } as Partial<Character>);
      setAnchor(anchor);
      await load();
      toast({ tone: "ok", text: "造型 6 项必填已齐：IP 锚点已同步到全片所有集" });
    } catch (e) {
      toast({ tone: "err", text: `造型保存失败：${errText(e)}` });
    }
  }

  async function saveSheet(text?: string) {
    if (!current) return;
    const value = String(text ?? anchor).trim();
    if (!value) {
      toast({ tone: "warn", text: "角色提示词不能为空" });
      return;
    }
    setSheetBusy(true);
    setDraftAnchor(value);
    try {
      await persistSheet(current, value, views);
      setAnchor(value);
      await load();
      toast({ tone: "ok", text: "角色提示词已保存（同时写回 appearance）" });
      window.dispatchEvent(
        new CustomEvent("f2-crew-note", {
          detail: { text: `提示词已保存：${String(current.name ?? "")}`, at: new Date().toISOString() },
        }),
      );
    } catch (e) {
      toast({ tone: "err", text: `保存失败：${errText(e)}` });
    } finally {
      setSheetBusy(false);
    }
  }

  /** 「从设定重新带入」：读回 appearance 原值（还未保存，确认无误再点保存） */
  function reimportAppearance() {
    const raw = String(current?.appearance ?? "").trim();
    if (!raw) {
      toast({ tone: "info", text: "「固定外观串」还是空的：直接在提示词里写一段，保存后即为设定来源" });
      return;
    }
    setDraftAnchor(raw);
    toast({ tone: "ok", text: "已带入固定外观串原文（还未保存）" });
  }

  function updateView(key: string, prompt: string) {
    setViews((list) => list.map((v) => (v.key === key ? { ...v, prompt } : v)));
  }

  /** 改视角名（自定义视角用；三槽的名字是约定俗成的，不让改） */
  function renameView(key: string, label: string) {
    setViews((list) => list.map((v) => (v.key === key ? { ...v, label } : v)));
  }

  /** 新增一个自定义视角：不限制数量，老板想补几个补几个 */
  function addView() {
    setViews((list) => {
      const n = list.filter((v) => String(v.key).startsWith("custom_")).length + 1;
      return [...list, { key: `custom_${n}_${Date.now().toString(36)}`, label: `自定义视角 ${n}`, prompt: "" }];
    });
  }

  /** 删除自定义视角（三槽 front/side/back 不让删：参考图基准要靠它们） */
  function removeView(key: string) {
    if ((SLOT_KEYS as readonly string[]).includes(key)) return;
    setViews((list) => list.filter((v) => v.key !== key));
  }

  /** 一次出三视图（正面 / 3⁄4 侧 / 背面），并把正面直接设为采用的参考图（资产页 genCasting 同源） */
  /** 补提示词：缺 sheet_prompt 的角色逐个用美术设定板生成并写库（与资产页自动分析同一条命令） */
  const [anchorBusy, setAnchorBusy] = useState(false);
  const [anchorProg, setAnchorProg] = useState("");

  async function fillAnchors() {
    const todo = rows.filter((r) => !String(r.sheet_prompt ?? "").trim());
    if (todo.length === 0 || anchorBusy) return;
    setAnchorBusy(true);
    let ok = 0;
    let fail = 0;
    const reasons: string[] = [];
    /** 本集镜头一次查全，供「哪些镜头用到这个角色」匹配用 */
    let shotRows: Shot[] = [];
    try {
      if (episode?.id) shotRows = await api.list<Shot>("shot", "episode_id", String(episode.id));
    } catch {
      shotRows = [];
    }
    const refsOf = (name: string) => {
      const n = name.trim();
      if (!shotRows.length || !n) return "";
      return shotRows
        .filter((x) => `${x.description ?? ""}${x.dialogue ?? ""}`.includes(n))
        .slice(0, 3)
        .map((x) => `镜${x.index_no}：${String(x.description ?? "").slice(0, 40)}`)
        .join("\n");
    };
    try {
      for (let i = 0; i < todo.length; i += 1) {
        setAnchorProg(`${i + 1}/${todo.length}`);
        const r = todo[i];
        try {
          const genderText =
            r.gender === "male" ? "性别：男" : r.gender === "female" ? "性别：女" : "";
          const desc =
            [genderText, String(r.appearance ?? ""), String(r.identity ?? ""), String(r.personality ?? "")]
              .filter((x) => x.trim())
              .join("；") || "（没有描述，请按名称补全合理外观）";
          const res = await api.generate("asset", {
            asset_kind: "character",
            asset_name: String(r.name ?? "未命名"),
            asset_desc: desc,
            world: String(project?.world ?? ""),
            // 同上：项目画风是资产一致性的核心输入
            style: String(project?.style_prompt ?? ""),
            shot_refs: refsOf(String(r.name ?? "")),
          });
          const sheet = res.asset_sheet;
          // G-17：模型必须回传 6 项必填齐全的 look；缺项即阻断，不写锚点、不写视角
          const look = normalizeLookObject(sheet?.look);
          const gaps = lookGaps(look);
          const invalid = String(sheet?.invalid_reason ?? "").trim();
          const modelAnchor = String(sheet?.anchor ?? "").trim();
          if (invalid || gaps.length > 0 || !modelAnchor) {
            fail += 1;
            reasons.push(
              `${String(r.name ?? "未命名")}：${
                invalid || (gaps.length > 0 ? `造型 6 项必填缺 ${gaps.join("、")}` : "模型没有返回提示词")
              }`,
            );
            continue;
          }
          // IP 锚点由结构化 look 按固定顺序拼出（跨集逐字一致，不采用模型自由发挥的措辞）
          const anchor = lookToAnchor(look);
          const newDesc = String(sheet?.description ?? "").trim();
          const patch: Record<string, unknown> = {
            id: String(r.id),
            look_json: stringifyLook(look),
            sheet_prompt: anchor,
            appearance: anchor,
            gender: look.gender || r.gender || "",
          };
          const views = sheet?.views ?? [];
          if (Array.isArray(views) && views.length > 0) patch.views_json = JSON.stringify(views);
          // 角色原本没有外观描述时，用模型给的一并补上（有描述就保留人工的）
          if (newDesc && !String(r.appearance ?? "").trim()) patch.appearance = newDesc;
          await api.upsert<{ id: string; sheet_prompt?: string }>(
            "character",
            patch as { id: string; sheet_prompt?: string },
          );
          ok += 1;
        } catch (e) {
          fail += 1;
          reasons.push(`${String(r.name ?? "未命名")}：${errText(e)}`);
        }
      }
      toast({
        tone: fail === 0 ? "ok" : "warn",
        text:
          fail === 0
            ? `已给 ${ok} 个角色补上 IP 造型与提示词`
            : `补提示词：成功 ${ok}，失败 ${fail}${reasons[0] ? `（${reasons[0]}）` : ""}`,
      });
      await load();
    } finally {
      setAnchorBusy(false);
      setAnchorProg("");
    }
  }

  /** 一键给「还没采用参考图」的角色逐个出三视图（每角色 3 张，会真实消耗额度） */

  async function planSheet(r: CastRow) {
    const n = String(r.name ?? "").trim();
    const shotRefs = n ? shotTexts.filter((t) => t.includes(n)).slice(0, 12).join("\n") : "";
    const res = await api.generate("asset", {
      project_title: project?.title ?? "",
      genre: project?.genre ?? "",
      platform: project?.platform ?? "",
      style: project?.style_prompt ?? "",
      world: project?.world ?? "",
      asset_kind: "character",
      asset_name: n,
      asset_desc: String(r.appearance ?? ""),
      shot_refs: shotRefs,
    });
    const sheet = res.asset_sheet;
    // G-17：缺项即阻断——模型没按 6 项必填回传 look / 锚点时整条不落库，并给出中文原因
    const look = normalizeLookObject(sheet?.look);
    const gaps = lookGaps(look);
    const invalid = String(sheet?.invalid_reason ?? "").trim();
    const modelAnchor = String(sheet?.anchor ?? "").trim();
    if (invalid || gaps.length > 0 || !modelAnchor) {
      throw new Error(
        invalid ||
          (gaps.length > 0
            ? `造型 6 项必填未齐（缺 ${gaps.join("、")}），本次结果已阻断、未落库`
            : "模型没有返回可用提示词"),
      );
    }
    const anchor = lookToAnchor(look);
    const merged = (sheet?.views ?? []).map((v) => ({ ...v }));
    for (const base of VIEW_PLAN) {
      if (!merged.some((x) => x.key === base.key)) merged.push({ ...base });
    }
    await persistSheet(r, anchor, merged, look);
    // 模型常常只回一部分视角，缺的用骨架补成空提示词；把「真的有几条能用」算清楚
    const filled = merged.filter((v) => String(v.prompt ?? "").trim()).length;
    return { anchor, views: merged, got: (sheet?.views ?? []).length, filled, want: VIEW_PLAN.length };
  }

  /** 补齐提示词：模型生成提示词 + 各视角提示词（资产页 genPlan 同源） */
  async function genPlan(r: CastRow) {
    if (planBusy || castingBusy) return;
    setPlanBusy(true);
    try {
      const sheet = await planSheet(r);
      setAnchor(sheet.anchor);
      setViews(sheet.views);
      await load();
      toast({
        tone: sheet.filled < sheet.want ? "warn" : "ok",
        text:
          sheet.filled < sheet.want
            ? `「${r.name}」提示词已生成，视角提示词 ${sheet.filled}/${sheet.want}：模型漏掉的 ${sheet.want - sheet.filled} 个视角要单独补或手写，空视角出不了图`
            : `「${r.name}」提示词已生成：提示词 1 条 + ${sheet.got} 个视角`,
      });
    } catch (e) {
      toast({ tone: "err", text: `补齐提示词失败：${errText(e)}` });
    } finally {
      setPlanBusy(false);
    }
  }

  /** 单视角出图（补视角弹窗里用；资产页 genOne 同源） */
  async function genOne(r: CastRow, v: AssetView) {
    const prompt = String(v.prompt ?? "").trim();
    if (!prompt) {
      toast({ tone: "warn", text: "这一格还没有提示词：先补文字，或点「补齐提示词」" });
      return;
    }
    if (viewBusy) return;
    setViewBusy(v.key);
    try {
      await persistSheet(r, anchor.trim(), views);
      const res: AssetSheetResult = await api.assetSheetGenerate("character", r.id, [{ key: v.key, label: v.label, prompt }], undefined, {
        providerId: genSettings.providerId || undefined,
        model: genSettings.model || undefined,
        negativePrompt: genSettings.negativePrompt.trim() || undefined,
        quality: genSettings.quality,
        ratio: genSettings.ratio,
        refPaths: genSettings.refPaths,
        size: imageSizeOf(genSettings.ratio, genSettings.quality),
      });
      if (res.failed > 0) throw new Error(String(res.error ?? "上游没有返回可用图像"));
      await load();
      toast({ tone: "ok", text: `「${r.name} · ${v.label ?? v.key}」已出图` });
    } catch (e) {
      toastSticky({
        tone: "err",
        text: `「${r.name} · ${v.label ?? v.key}」出图失败：${errText(e)}（详情见「生成记录」页）`,
        action: { label: "去生成记录", onClick: () => window.dispatchEvent(new CustomEvent("f2-goto", { detail: "jobs" })) },
      });
    } finally {
      setViewBusy("");
    }
  }

  /** 上传实拍图：从本地挑一张直接当正面基准（与资产页 uploadStill 同口径） */

  return { addView, anchorBusy, saveLook, syncFromScript, anchorProg, fillAnchors, genOne, genPlan, persistSheet, planSheet, reimportAppearance, removeView,
     renameView, saveSheet, updateView,
  };
}

/** useCastingSheetActions 的对外类型。 */
export type CastingSheetActions = ReturnType<typeof useCastingSheetActions>;
