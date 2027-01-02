/**
 * 角色与场景 · 出图与定妆动作
 *
 * 批量/单体定妆、参考图出图、上传静帧、设为参考图。
 */
import type { CastingState } from "./useCastingState";
import type { CastingDerived } from "./useCastingDerived";
import { ACTIONS } from "../../lib/actions";
import { CAST_SLOTS, SLOT_LABELS, adoptedOf, errText, looksLikeRefSheet, refList, type CastRow } from "./shared";
import { imageSizeOf, type CharacterGenSettings } from "./imageSettings";
import { api, assetUrl, type AssetGenOpts, type AssetSheetResult, type Character } from "../../lib/api";
import { confirmAction, toast, toastSticky } from "../../components/ui";
import { pickImageFile } from "../../lib/pickFile";

export function useCastingImageActions(s: CastingState, d: CastingDerived) {
  const { castingBusy, genSettings, load, projectId, refBusy, rows, setZoom, views,
     setCastingBusy, setCastingProg, setRefBusy,
  } = s;
  const { current,
  } = d;

  /** 角色页「图片生成设置」→ 真实出图参数（模型覆盖 / 多参考图 / 比例 / 质量 / 负向） */
  const optsOf = (g: CharacterGenSettings = genSettings): AssetGenOpts => ({
    providerId: g.providerId || undefined,
    model: g.model || undefined,
    negativePrompt: g.negativePrompt.trim() || undefined,
    quality: g.quality,
    ratio: g.ratio,
    refPaths: g.refPaths,
    size: imageSizeOf(g.ratio, g.quality),
  });

  async function genAllCasting() {
    const todo = rows.filter((r) => !adoptedOf(r));
    if (todo.length === 0 || castingBusy) return;
    const go = await confirmAction({
      title: `给 ${todo.length} 个未采用参考图角色出三视图？`,
      desc: `每个角色 3 张（正面 / 3⁄4 侧 / 背面），共约 ${todo.length * 3} 张图。\n会真实调用生图模型并消耗额度。`,
      confirmText: "开始出图",
      danger: true,
    });
    if (!go) return;
    setCastingBusy(true);
    let ok = 0;
    let fail = 0;
    try {
      for (let i = 0; i < todo.length; i += 1) {
        setCastingProg(`${i + 1}/${todo.length}`);
        try {
          const res = await api.assetSheetGenerate("character", todo[i].id, CAST_SLOTS, undefined, optsOf());
          if (res.ok || res.done > 0) ok += 1;
          else fail += 1;
        } catch {
          fail += 1;
        }
      }
      toast({
        tone: fail === 0 ? "ok" : "warn",
        text: fail === 0 ? `已给 ${ok} 个角色出完参考图` : `完成 ${ok} 个，失败 ${fail} 个（看任务页详情）`,
      });
      await load();
    } finally {
      setCastingBusy(false);
      setCastingProg("");
    }
  }

  async function genCasting(r: CastRow) {
    if (castingBusy) return;
    setCastingBusy(true);
    try {
      setCastingProg("0/…");
      // 视角数量放开：按当前列表里「有提示词的视角」出图，三槽用固定提示词兜底
      const want = (views.length ? views : CAST_SLOTS)
        .map((v) => {
          const slot = CAST_SLOTS.find((x) => x.key === v.key);
          const prompt = String(v.prompt ?? "").trim() || (slot ? slot.prompt : "");
          return { ...v, prompt };
        })
        .filter((v) => String(v.prompt ?? "").trim() !== "");
      if (want.length === 0) throw new Error("没有可出图的视角：先补描述或点「+ 新增视角」");
      setCastingProg(`0/${want.length}`);
      const opts = optsOf();
      const res: AssetSheetResult = await api.assetSheetGenerate("character", r.id, want, undefined, opts);
      // 进度按后端真实结果报，不写死 3/3
      setCastingProg(`${res.done}/${res.total || want.length}`);
      if (!res.ok && res.done === 0) {
        throw new Error(res.error || "三视图一张都没出成");
      }
      // 正面优先：结果里带图的 views 直接给出该视角最新图；拿不到再退到照片表第一张
      const front = res.views.find((v) => v.key === "front" && v.image)?.image ?? "";
      const fresh = await api.assetList<Character>("character", projectId);
      const row = fresh.find((x) => String(x.id) === String(r.id)) ?? null;
      const target = front || refList(row).concat(refList(r))[0] || "";
      if (target) {
        // 参考图落在照片表（角色同时回写 casting_ref 兼容旧读取）
        await api.assetPhotoAdopt("character", r.id, { path: target, projectId });
      }
      await load();
      const failedViews = res.views.filter((v) => !v.image).map((v) => v.label || v.key);
      const down = (res.downgrade ?? []).join("；");
      if (res.failed > 0 || failedViews.length > 0) {
        toastSticky({
          tone: "warn",
          text: `三视图部分失败：${res.done}/${res.total} 成功${
            failedViews.length ? `（缺 ${failedViews.join("、")}）` : ""
          }${res.error ? `；${res.error}` : ""}${down ? `；${down}` : ""}`,
        });
      } else {
        toast({
          tone: target ? "ok" : "warn",
          text: target
            ? `三视图出图完成：${res.done} 张已入库（${opts.size}${down ? `，${down}` : ""}），正面已设为参考图基准`
            : "三视图已出图，但没有拿到可用路径，请到「生成记录」页看详情",
          action: target ? { label: "查看", onClick: () => setZoom({ items: [{ src: assetUrl(target), caption: "参考图" }], index: 0 }) } : undefined,
        });
      }
    } catch (e) {
      // 全失败必须常驻：5 秒消失会让用户以为「已经出图了」
      toastSticky({
        tone: "err",
        text: `三视图出图失败：${errText(e)}（详情见「生成记录」页）`,
        action: { label: "去生成记录", onClick: () => window.dispatchEvent(new CustomEvent("f2-goto", { detail: "jobs" })) },
      });
    } finally {
      setCastingBusy(false);
      setCastingProg("");
    }
  }

  /** 追加参考图：按现有提示词单张出图（资产页 genRef 同源） */
  async function genRef(r: CastRow) {
    if (refBusy) return;
    setRefBusy(true);
    try {
      const opts = optsOf();
      const res = await api.assetImageGenerate("character", r.id, undefined, undefined, opts);
      await load();
      const down = (res.downgrade ?? []).join("；");
      toast({ tone: "ok", text: `「${r.name}」参考图已追加一张（${opts.size}${down ? `，${down}` : ""}）` });
    } catch (e) {
      toastSticky({
        tone: "err",
        text: `「${r.name}」参考图生成失败：${errText(e)}（详情见「生成记录」页）`,
        action: { label: "去生成记录", onClick: () => window.dispatchEvent(new CustomEvent("f2-goto", { detail: "jobs" })) },
      });
    } finally {
      setRefBusy(false);
    }
  }

  /** 生成提示词与视角提示词并落库；只回数据，不改当前草稿（genPlan 用） */

  async function uploadStill() {
    if (!current) return;
    const path = await pickImageFile("选择实拍图");
    if (!path) return;
    try {
      await api.assetPhotoAdopt("character", current.id, { path, projectId });
      await load();
      toast({ tone: "ok", text: `已上传并设为「${String(current.name ?? "")}」的正面基准` });
      window.dispatchEvent(
        new CustomEvent("f2-crew-note", {
          detail: { text: `上传了「${String(current.name ?? "")}」的实拍图`, at: new Date().toISOString() },
        }),
      );
    } catch (e) {
      toast({ tone: "err", text: `上传失败：${errText(e)}` });
    }
  }

  /**
   * 把展示中的定妆图设为参考图（正面基准）/ 采用为其它视角：
   * - front / 未标视角 → 参考图基准（镜头出图带它当参考），不是拼片时只事后提醒一句；
   * - side / back → 只采用该视角，基准不动。
   */
  async function setCasting(path: string, key = "front") {
    if (!current) return;
    const isBase = key === "front" || key === "";
    const okSheet = isBase ? await looksLikeRefSheet(path) : true;
    try {
      await api.assetPhotoAdopt("character", current.id, { path, projectId });
      await load();
      const label = isBase ? "正面基准" : `${SLOT_LABELS[key] ?? key}视角`;
      if (isBase && !okSheet) {
        toast({
          tone: "warn",
          text: `已设为「${current.name}」的${label}；这张不像三视图拼片，跨镜一致性可能不稳，要更稳就走三视图`,
          action: { label: ACTIONS.cast.label, onClick: () => void genCasting(current) },
        });
      } else {
        toast({
          tone: "ok",
          text: isBase
            ? `已把这张设为「${current.name}」的${label}，镜头出图会带它当参考`
            : `已采用「${current.name}」的${label}：各视角各留一张，正面基准不变`,
        });
      }
    } catch (e) {
      toast({ tone: "err", text: `设置失败：${errText(e)}` });
    }
  }

  return { genAllCasting, genCasting, genRef, optsOf, setCasting, uploadStill,
  };
}

/** useCastingImageActions 的对外类型。 */
export type CastingImageActions = ReturnType<typeof useCastingImageActions>;
