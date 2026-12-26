/**
 * 角色与场景 · 出图与定妆动作
 *
 * P3 拆分：只做代码移动。批量/单体定妆、影响面重算、参考图出图、上传静帧、采用与删图。
 */
import type { CastingState } from "./useCastingState";
import type { CastingDerived } from "./useCastingDerived";
import { ACTIONS } from "../../lib/actions";
import { CAST_SLOTS, SIZE, SLOT_LABELS, adoptedOf, errText, looksLikeRefSheet, refList, type CastRow } from "./shared";
import { lookFromCharacter, lookGate } from "../../lib/look";
import { api, assetUrl, type AssetPhoto, type AssetSheetResult, type CastingImpactShot, type Character } from "../../lib/api";
import { confirmAction, toast, toastSticky } from "../../components/ui";
import { pickImageFile } from "../../lib/pickFile";

export function useCastingImageActions(s: CastingState, d: CastingDerived) {
  const { castingBusy, delBusy, impact, load, loadImpact, photos, projectId, refBusy, regenBusy, rows,
     setCastingBusy, setCastingProg, setDelBusy, setPhotoBump, setRefBusy, setRegenBusy, setRegenProg,
     setSelPhoto, setZoom, views,
  } = s;
  const { current,
  } = d;

  async function genAllCasting() {
    const todo = rows.filter((r) => !adoptedOf(r));
    if (todo.length === 0 || castingBusy) return;
    // G-17 缺项即阻断：造型 6 项必填不齐的角色不允许出定妆图（先拦再问，避免白花额度）
    const blocked = todo
      .map((r) => ({ r, gate: lookGate(lookFromCharacter(r)) }))
      .filter((x) => !x.gate.ok);
    if (blocked.length > 0) {
      const names = blocked
        .slice(0, 4)
        .map((x) => `${String(x.r.name ?? "未命名")}（缺 ${x.gate.gaps.join("、")}）`)
        .join("；");
      toastSticky({
        tone: "err",
        text: `造型不完整，已阻断出图：${names}${blocked.length > 4 ? ` 等 ${blocked.length} 人` : ""}。先在「造型」补齐 6 项必填（性别 / 年龄段 / 发型发色 / 上装 / 下装 / 鞋）再出定妆图`,
      });
      return;
    }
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
          const res = await api.assetSheetGenerate("character", todo[i].id, CAST_SLOTS, SIZE);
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
    // G-17 缺项即阻断：造型 6 项必填不齐不出定妆图（与后端 asset_sheet_generate 同一道闸门）
    const gate = lookGate(lookFromCharacter(r));
    if (!gate.ok) {
      toastSticky({ tone: "err", text: gate.message });
      return;
    }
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
      const res: AssetSheetResult = await api.assetSheetGenerate("character", r.id, want, SIZE);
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
      // 定妆换了，之前的镜头图可能已经跟不上：顺手刷新影响面
      void loadImpact(r.id);
      const failedViews = res.views.filter((v) => !v.image).map((v) => v.label || v.key);
      if (res.failed > 0 || failedViews.length > 0) {
        toastSticky({
          tone: "warn",
          text: `三视图部分失败：${res.done}/${res.total} 成功${
            failedViews.length ? `（缺 ${failedViews.join("、")}）` : ""
          }${res.error ? `；${res.error}` : ""}`,
        });
      } else {
        toast({
          tone: target ? "ok" : "warn",
          text: target
            ? `三视图出图完成：${res.done} 张已入库，各视角已各默认一张（看着不对可在候选里换）`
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

  /**
   * 把没跟上这版定妆的镜头图逐镜重出一遍。
   * 只重出「确认落后」和「还没图」的镜子；拿不准（unknown）不动，避免乱花钱。
   * 「纯文生图（text）」不重出：通道不支持参考图是既定事实，重出也是文字锁，
   * 只有定妆换过（图早于定妆）才会被判成 stale 排进来。
   * 显式重出走后端 force_adopt，出图即采用；每镜回读 text_anchor_on 校验文字锁生效。
   */
  async function regenImpact() {
    if (!impact || regenBusy) return;
    const targets = impact.shots.filter((s) => s.status === "stale" || s.status === "no_image");
    if (!targets.length) {
      toast({ tone: "info", text: "没有需要重出的镜头" });
      return;
    }
    setRegenBusy(true);
    let ok = 0;
    const textOnly: string[] = [];
    const noLock: string[] = [];
    const fails: string[] = [];
    const label = (s: CastingImpactShot) => `第${s.episode_index}集·${s.index_no ?? "?"}镜`;
    try {
      for (let i = 0; i < targets.length; i++) {
        const s = targets[i];
        setRegenProg(`${i + 1}/${targets.length}`);
        try {
          const r = await api.imageGenerate(s.shot_id, undefined, undefined, undefined, true);
          if (!r?.ok || !String(r.path ?? "").trim()) {
            fails.push(label(s));
            continue;
          }
          ok += 1;
          if (!r.reference_used) {
            textOnly.push(label(s));
            if (!r.text_anchor_on) noLock.push(label(s));
          }
        } catch {
          fails.push(label(s));
        }
      }
      const parts = [`重出完成：成功 ${ok} 镜`];
      if (fails.length) parts.push(`失败 ${fails.length} 镜（${fails.slice(0, 3).join("、")}${fails.length > 3 ? " 等" : ""}）`);
      if (textOnly.length) parts.push(`其中 ${textOnly.length} 镜走纯文生图，已用提示词锁死人物外观`);
      if (noLock.length) parts.push(`${noLock.length} 镜没加上文字锁，建议检查角色的外观描述`);
      const text = parts.join("；");
      if (fails.length || noLock.length) toastSticky({ tone: "warn", text });
      else toast({ tone: "ok", text, action: { label: "去看分镜", onClick: () => window.dispatchEvent(new CustomEvent("f2-goto", { detail: "storyboard" })) } });
      await loadImpact(impact.character_id);
      await load();
    } finally {
      setRegenBusy(false);
      setRegenProg("");
    }
  }

  /** 追加参考图：按现有提示词单张出图（资产页 genRef 同源） */
  async function genRef(r: CastRow) {
    if (refBusy) return;
    // G-17 缺项即阻断：造型不完整不出参考图（后端 asset_image_generate 同样会拒）
    const gate = lookGate(lookFromCharacter(r));
    if (!gate.ok) {
      toastSticky({ tone: "err", text: gate.message });
      return;
    }
    setRefBusy(true);
    try {
      await api.assetImageGenerate("character", r.id);
      await load();
      toast({ tone: "ok", text: `「${r.name}」参考图已追加一张` });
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
      void loadImpact(current.id);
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
   * 采用一张图（点哪张就采用哪张，不再弹确认）：
   * - 正面 / 未标视角 → 参考图基准（镜头出图带它当参考），不是拼片时只事后提醒一句；
   * - 侧面 / 背面等其它视角 → 只采用该视角（各视角各留一张），基准不动。
   * 「有就默认一个、看着不对再过来换」：默认已由 ensure_adopted 铺好，这里只处理人工改选。
   */
  async function setCasting(path: string, photoId?: string) {
    if (!current) return;
    const vk = String(photos.find((x) => String(x.path ?? "") === path)?.view_key ?? "").trim();
    const isBase = vk === "" || vk === "front";
    // 只在正面做一次轻量自检，用于事后提示，不拦操作
    const okSheet = isBase ? await looksLikeRefSheet(path) : true;
    try {
      // 采用统一走照片表：同资产同视角只留一张 adopted；角色只有正面基准会回写 casting_ref
      await api.assetPhotoAdopt("character", current.id, photoId ? { photoId } : { path, projectId });
      await load();
      const label = isBase ? "正面基准" : `${SLOT_LABELS[vk] ?? vk}视角`;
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

  /**
   * 删掉一张候选图：表行软删（后端留审计），磁盘文件默认一起删，
   * 但后端只删本项目数据目录里的图，目录外的图只摘表、留文件。
   * 删的若是当前参考图基准，后端会清空基准，这里同步取消选中。
   */
  async function removePhoto(p: AssetPhoto, label: string) {
    if (!current || delBusy) return;
    const path = String(p.path ?? "");
    const isBase = Number(p.adopted ?? 0) === 1 && adoptedOf(current) === path;
    const ok = await confirmAction({
      title: isBase ? `删除「${current.name}」的${label}参考图基准？` : `从「${current.name}」的${label}候选里删除这张？`,
      desc: isBase
        ? "删掉后基准会清空，镜头出图就没这张参考了。磁盘上的图片会一起删除。"
        : "磁盘上的图片会一起删除，删了找不回来。",
      confirmText: "删除",
      danger: true,
    });
    if (!ok) return;
    setDelBusy(String(p.id));
    try {
      const r = await api.assetPhotoDelete("character", current.id, [String(p.id)]);
      if (r.base_cleared) {
        setSelPhoto("");
        setZoom(null);
      }
      setPhotoBump((n) => n + 1);
      await load();
      const kept = r.kept_files.length > 0 ? `；有 ${r.kept_files.length} 个文件不在数据目录内，只摘了记录没删盘` : "";
      toast({
        tone: "ok",
        text: `已删除 ${r.deleted} 张${label}图，清理文件 ${r.files_removed} 个${kept}${r.base_cleared ? "；参考图基准已清空" : ""}`,
      });
    } catch (e) {
      toast({ tone: "err", text: `删除失败：${errText(e)}` });
    } finally {
      setDelBusy("");
    }
  }

  return { genAllCasting, genCasting, genRef, regenImpact, removePhoto, setCasting, uploadStill,
  };
}

/** useCastingImageActions 的对外类型。 */
export type CastingImageActions = ReturnType<typeof useCastingImageActions>;
