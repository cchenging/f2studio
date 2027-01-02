/**
 * 角色与场景 · 抽屉草稿回填与副作用
 * 角色切换时回填提示词/视角/图片生成设置/音色草稿，处理 Esc 关闭与就绪徽章聚焦。
 */
import { hasOverlayOpen } from "../../lib/overlay";
import type { CastingState } from "./useCastingState";
import type { CastingDerived } from "./useCastingDerived";
import { VIEW_PLAN, adoptedOf, parseViews } from "./shared";
import { readGenSettings } from "./imageSettings";
import { api } from "../../lib/api";
import { confirmAction } from "../../components/ui";
import { useEffect, useRef } from "react";

export function useCastingDraft(s: CastingState, d: CastingDerived) {
  const { anchorDirty, drawerFocus, openId, pickOpen, projectId, refPickerOpen, rows, setAnchor, setDesignCustomReq,
     setDrawerFocus, setGenSettings, setOpenId, setRefLibrary, setRefPickerOpen, setVoiceEmotion, setVoiceMsg, setVoiceName,
     setVoiceRate, setViews, setViewsModal, viewsModal } = s;
  const { current } = d;

  /* 后台视图/视角刷新不得覆盖未保存提示词；切角色才强制回填新角色提示词 */
  const lastCharId = useRef("");
  useEffect(() => {
    if (!current) {
      lastCharId.current = "";
      setAnchor("");
      setViews(VIEW_PLAN.map((v) => ({ ...v })));
      return;
    }
    const switched = lastCharId.current !== String(current.id);
    lastCharId.current = String(current.id);
    if (switched || !anchorDirty) setAnchor(String(current.sheet_prompt ?? ""));
    setViews(parseViews(current.views_json));
  }, [current?.id, current?.sheet_prompt, current?.views_json, anchorDirty]);

  /* 切换角色：回填该角色的图片生成设置与「添加参考图」可选资产库 */
  useEffect(() => {
    if (!current) {
      setRefLibrary([]);
      return;
    }
    setGenSettings(readGenSettings(String(current.id)));
    setDesignCustomReq("");
    let alive = true;
    void (async () => {
      const mine: { path: string; label: string }[] = [];
      try {
        const list = await api.assetPhotos("character", String(current.id));
        for (const p of list) {
          const path = String(p.path ?? "").trim();
          if (path) mine.push({ path, label: String(p.name || p.view_key || "参考图") });
        }
      } catch {
        /* 资产库读不到也不影响上传参考图 */
      }
      const others = rows
        .filter((r) => String(r.id) !== String(current.id))
        .map((r) => ({ path: adoptedOf(r), label: `${String(r.name ?? "")} · 定妆` }))
        .filter((x) => !!x.path);
      if (alive) setRefLibrary([...mine, ...others].slice(0, 60));
    })();
    return () => {
      alive = false;
    };
  }, [current?.id, setGenSettings, setRefLibrary, setDesignCustomReq]);

  /* 音色草稿：切角色时回填已采用的音色（快速切换丢弃过期请求） */
  useEffect(() => {
    let alive = true;
    setVoiceMsg("");
    if (!current) {
      setVoiceName("");
      return;
    }
    void (async () => {
      try {
        const list = await api.voiceList(projectId || undefined);
        if (!alive) return;
        const mine = list.find((v) => String(v.character_id ?? "") === String(current.id) && Number(v.adopted ?? 0) === 1);
        setVoiceName(String(mine?.voice ?? ""));
        setVoiceRate(String(mine?.rate ?? 1));
        setVoiceEmotion(String(mine?.emotion ?? ""));
      } catch {
        /* 读不到就留空 */
      }
    })();
    return () => {
      alive = false;
    };
  }, [current?.id, projectId]);

  /* 换角色：收起弹层，避免上一人的状态串场 */
  useEffect(() => {
    setViewsModal(false);
    setRefPickerOpen(false);
  }, [openId]);

  /* 抽屉 Esc 关闭（弹窗自己处理 Esc，避免连带把抽屉关了） */
  useEffect(() => {
    if (!openId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || hasOverlayOpen()) return;
      if (pickOpen || viewsModal || refPickerOpen) return;
      void (async () => {
        if (anchorDirty) {
          const go = await confirmAction({
            title: "生成的提示词还没保存",
            desc: "关闭抽屉会丢失未保存的提示词改动。要放弃吗？",
            confirmText: "放弃并关闭",
            danger: true,
          });
          if (!go) return;
        }
        setOpenId("");
      })();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openId, pickOpen, viewsModal, refPickerOpen, anchorDirty]);

  /* 剧组群联动：抽屉选中哪个角色，侧栏就聚焦到谁 */
  useEffect(() => {
    if (!openId) return;
    const r = rows.find((x) => String(x.id) === openId);
    if (!r) return;
    window.dispatchEvent(
      new CustomEvent("f2-focus", { detail: { kind: "角色", name: String(r.name ?? "") } }),
    );
  }, [openId, rows]);

  /* 就绪徽章直达抽屉「图片展示」或「角色提示词」 */
  useEffect(() => {
    if (!openId || !drawerFocus) return;
    const t = window.setTimeout(() => {
      const el =
        drawerFocus === "anchor"
          ? document.getElementById("cast-anchor-input")
          : document.getElementById("cast-casting-card");
      el?.scrollIntoView({ block: "center", behavior: "smooth" });
      if (drawerFocus === "anchor") (el as HTMLTextAreaElement | null)?.focus();
      setDrawerFocus("");
    }, 120);
    return () => window.clearTimeout(t);
  }, [openId, drawerFocus]);

  return {};
}

/** useCastingDraft 的对外类型。 */
export type CastingDraft = ReturnType<typeof useCastingDraft>;
