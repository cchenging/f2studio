/**
 * 角色与场景 · 抽屉草稿与构图自检
 *
 * P3 拆分：只做代码移动。角色切换时回填小传/定妆提示词/三视图草稿，
 * 以及候选图构图自检缓存（路径 → 是否被裁），都不改变业务判断。
 */
import { hasOverlayOpen } from "../../lib/overlay";
import type { CastingState } from "./useCastingState";
import type { CastingDerived } from "./useCastingDerived";
import { VIEW_PLAN, parseViews } from "./shared";
import { api, type AssetFrameFit } from "../../lib/api";
import { useEffect, useRef, useState } from "react";

export function useCastingDraft(s: CastingState, d: CastingDerived) {
  const { anchor, drawerFocus, load, loadImpact, openId, photoBump, pickOpen, projectId, rows, setAnchor, setBio, setDrawerFocus, setOpenId, setPhotos, setSelPhoto, setViews, setViewsModal, setVoiceEmotion, setVoiceMsg, setVoiceName, setVoiceRate, viewsModal } = s;
  const { current, photoGroups } = d;


  useEffect(() => {
    if (!current) {
      setBio(null);
      setAnchor("");
      setViews(VIEW_PLAN.map((v) => ({ ...v })));
      return;
    }
    setBio({
      name: String(current.name ?? ""),
      role: String(current.role ?? "") || "配角",
      gender: String(current.gender ?? "") || "unspecified",
      identity: String(current.identity ?? ""),
      personality: String(current.personality ?? ""),
      goal: String(current.goal ?? ""),
    });
    setAnchor(String(current.sheet_prompt ?? ""));
    setViews(parseViews(current.views_json));
  }, [current?.id, current?.name, current?.role, current?.gender, current?.identity, current?.personality, current?.goal, current?.sheet_prompt, current?.views_json]);

  /* 当前角色照片（统一照片表，含分镜回流草案）；rows 变化（adopt 后）也刷新 */
  useEffect(() => {
    let alive = true;
    (async () => {
      if (!current) {
        setPhotos([]);
        setSelPhoto("");
        return;
      }
      try {
        // 先补默认：每个视角有图但没采用时自动挑一张，用户进来就是「已选好」的状态
        let filled = 0;
        try {
          filled = (await api.assetPhotoEnsureAdopted("character", current.id)).adopted;
        } catch {
          filled = 0; // 补位失败不影响看图，别把照片墙拖下水
        }
        const list = await api.assetPhotos("character", current.id);
        if (alive) setPhotos(list);
        // 有补位时基准可能刚变，刷新 rows 让 casting_ref / adopted_path 跟上
        if (alive && filled > 0) void load();
      } catch {
        if (alive) setPhotos([]);
      }
    })();
    return () => {
      alive = false;
    };
  }, [current?.id, rows, photoBump]);

  /* 换角色 / 定妆变化后，重算这版定妆对出场镜头的影响面 */
  useEffect(() => {
    void loadImpact(current?.id ?? "");
  }, [current?.id, current?.casting_ref, current?.adopted_path, rows, loadImpact]);

  /* 换角色：收起弹层，避免上一人的状态串场 */
  useEffect(() => {
    setViewsModal(false);
  }, [openId]);

  /* 音色草稿：切角色时回填已采用的音色 */
  useEffect(() => {
    // 切角色很快：上一个角色的音色请求回来时必须丢弃，否则会把新角色的音色覆盖掉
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

  /* 抽屉 Esc 关闭（弹窗自己处理 Esc，避免连带把抽屉关了） */
  useEffect(() => {
    if (!openId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || hasOverlayOpen()) return;
      if (pickOpen || viewsModal) return;
      setOpenId("");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openId, pickOpen, viewsModal]);

  /* 剧组群联动：抽屉选中哪个角色，侧栏就聚焦到谁（无监听方时 dispatchEvent 不报错） */
  useEffect(() => {
    if (!openId) return;
    const r = rows.find((x) => String(x.id) === openId);
    if (!r) return;
    window.dispatchEvent(
      new CustomEvent("f2-focus", { detail: { kind: "角色", name: String(r.name ?? "") } }),
    );
  }, [openId, rows]);

  /* 就绪徽章直达抽屉对应小节 */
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

  const [fits, setFits] = useState<Record<string, AssetFrameFit | null>>({});
  const fitsRef = useRef<Record<string, AssetFrameFit | null>>({});
  useEffect(() => {
    const paths = photoGroups.flatMap(([, list]) => list.map((p) => String(p.path ?? ""))).filter(Boolean);
    const todo = paths.filter((p) => !(p in fitsRef.current));
    if (todo.length === 0) return;
    let alive = true;
    void (async () => {
      const next: Record<string, AssetFrameFit | null> = {};
      for (const p of todo) {
        try {
          next[p] = await api.assetFrameFit(p);
        } catch {
          next[p] = null;
        }
      }
      if (!alive) return;
      fitsRef.current = { ...fitsRef.current, ...next };
      setFits(fitsRef.current);
    })();
    return () => {
      alive = false;
    };
  }, [photoGroups]);

  return { fits,
  };
}

/** useCastingDraft 的对外类型。 */
export type CastingDraft = ReturnType<typeof useCastingDraft>;
