/**
 * 分镜页 · 镜头级键盘流（G-13）。
 *
 * 把 keydown 解析交给纯逻辑 `lib/shotKeyboard.ts`，这里只负责把动作落到页面状态与接口：
 * J/K 切镜（复用 selId + `shot-<id>` 锚点滚动）、1–4 采用当前镜画面候选、Space 预览、
 * D 标 / 取消草案、? 快捷键帮助。
 *
 * 监听挂在 window 上：分镜页是条件渲染的（切走工作区即卸载），不会影响其他页面。
 */
import { useEffect, useRef } from "react";
import { api, assetUrl, type Shot } from "../../lib/api";
import { hasOverlayOpen } from "../../lib/overlay";
import {
  anyOverlayOpen,
  imageCandidates,
  nextShotId,
  resolveShotShortcut,
  toggleDraft,
} from "../../lib/shotKeyboard";
import { toast } from "../../components/ui";

export interface ShotZoomState {
  items: { src: string; caption?: string }[];
  index: number;
}

export interface ShotVideoOpenState {
  src: string;
  title: string;
  shotId?: string;
  indexNo?: number;
  autoPlay?: boolean;
}

export interface ShotKeyboardInputs {
  shots: Shot[];
  selId: string;
  setSelId: (id: string) => void;
  /** 重新拉当前集镜头（采用候选 / 改草案后刷新） */
  load: () => Promise<void>;
  /** 保存本镜字段；返回是否写入成功（失败时内部已 toast） */
  patchShot: (s: Shot, patch: Partial<Shot>) => Promise<boolean | void>;
  setZoom: (v: ShotZoomState | null) => void;
  setVideoOpen: (v: ShotVideoOpenState | null) => void;
  setHelpOpen: (open: boolean) => void;
}

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function scrollShotIntoView(id: string) {
  if (!id) return;
  window.setTimeout(() => {
    const el = document.getElementById(`shot-${id}`);
    el?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, 30);
}

export function useShotKeyboard(inputs: ShotKeyboardInputs) {
  /** 用 ref 拿最新状态：键盘监听只挂一次，避免每次镜头刷新都重绑 */
  const latest = useRef(inputs);
  latest.current = inputs;
  /** 采用 / 标草案在途锁：连按不并发打同一个接口 */
  const busyRef = useRef(false);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const overlayOpen = hasOverlayOpen() || anyOverlayOpen(document);
      const action = resolveShotShortcut(e, { overlayOpen });
      if (!action) return;

      const cur = latest.current;
      const shots = cur.shots;

      if (action.type === "help") {
        e.preventDefault();
        cur.setHelpOpen(true);
        return;
      }

      if (action.type === "next" || action.type === "prev") {
        if (shots.length === 0) return;
        e.preventDefault();
        const target = nextShotId(shots, cur.selId, action.type === "next" ? 1 : -1);
        if (!target || target === cur.selId) return;
        cur.setSelId(target);
        scrollShotIntoView(target);
        return;
      }

      const selected = shots.find((s) => String(s.id) === cur.selId);

      if (action.type === "preview") {
        const shot = selected ?? shots[0];
        if (!shot) return;
        e.preventDefault();
        if (!selected) cur.setSelId(String(shot.id));
        const indexNo = Number(shot.index_no);
        const video = String(shot.video_path ?? "").trim();
        if (video) {
          cur.setVideoOpen({
            src: assetUrl(video),
            title: `镜头 ${indexNo} · 视频预览`,
            shotId: String(shot.id),
            indexNo,
          });
          return;
        }
        const withImage = shots.filter((s) => String(s.image_path ?? "").trim() !== "");
        if (!String(shot.image_path ?? "").trim()) {
          toast({ tone: "info", text: `第${indexNo}镜未生成视频，也没有分镜静帧：先出图或生视频` });
          return;
        }
        const at = withImage.findIndex((s) => String(s.id) === String(shot.id));
        cur.setZoom({
          items: withImage.map((s) => ({
            src: assetUrl(String(s.image_path)),
            caption: `第${Number(s.index_no)}镜 · 分镜静帧（非视频封面，来源：出图/候选采用）`,
          })),
          index: at >= 0 ? at : 0,
        });
        return;
      }

      if (action.type === "draft") {
        if (!selected) {
          e.preventDefault();
          toast({ tone: "info", text: "先用 J / K 选中一镜，再按 D 标草案" });
          return;
        }
        const t = toggleDraft(selected);
        if (!t.ok) {
          e.preventDefault();
          toast({ tone: "warn", text: `第${Number(selected.index_no)}镜还没有画面，不能标草案` });
          return;
        }
        e.preventDefault();
        if (busyRef.current) return;
        busyRef.current = true;
        void (async () => {
          try {
            const ok = await cur.patchShot(selected, { image_draft: t.next });
            if (ok !== false) {
              toast({
                tone: t.next === 1 ? "warn" : "ok",
                text:
                  t.next === 1
                    ? `第${Number(selected.index_no)}镜已标为草案：合成时跳过，不会进成片；再按 D 取消`
                    : `第${Number(selected.index_no)}镜已取消草案标记：恢复为正式画面`,
              });
            }
          } finally {
            busyRef.current = false;
          }
        })();
        return;
      }

      if (action.type === "adopt") {
        e.preventDefault();
        if (!selected) {
          toast({ tone: "info", text: "先用 J / K 选中一镜，再按 1–4 采用候选" });
          return;
        }
        if (busyRef.current) return;
        busyRef.current = true;
        const shot = selected;
        const n = action.index;
        void (async () => {
          try {
            const rows = await api.shotAssetsList(String(shot.id));
            const cands = imageCandidates(rows);
            if (cands.length === 0) {
              toast({
                tone: "info",
                text: `第${Number(shot.index_no)}镜还没有画面候选：先出图或去「更多工具 → 产物候选」确认`,
              });
              return;
            }
            if (n > cands.length) {
              toast({
                tone: "warn",
                text: `第${Number(shot.index_no)}镜只有 ${cands.length} 张画面候选（按了 ${n}）`,
              });
              return;
            }
            const pick = cands[n - 1] as { id?: unknown; adopted?: unknown; path?: unknown };
            if (Number(pick.adopted ?? 0) === 1) {
              toast({ tone: "info", text: `第${Number(shot.index_no)}镜第 ${n} 张候选已经是当前采用` });
              return;
            }
            await api.shotAssetAdopt(String(pick.id));
            await latest.current.load();
            const file = String(pick.path ?? "").split(/[\\/]/).pop() ?? "";
            toast({
              tone: "ok",
              text: `第${Number(shot.index_no)}镜已采用第 ${n} 张画面候选${file ? `（${file}）` : ""}`,
            });
          } catch (err) {
            toast({ tone: "err", ttl: 8000, text: `采用候选失败：${errText(err)}` });
          } finally {
            busyRef.current = false;
          }
        })();
      }
    }

    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  /** 2026-12-28 用户拍板：分镜区滚轮往下滚一下 = 下一镜，并且直接播放预览。
   *  生效范围：主内容滚动区（#ws-scroll）且当前在分镜页（存在 [data-sb-card] 镜头锚点）；
   *  浮层打开/输入框聚焦/在输入框内滚动时不触发；
   *  节流 600ms，防止一格滚出十几镜。没有视频的镜自动跳过（只播有视频的）。 */
  useEffect(() => {
    let last = 0;
    function onWheel(e: WheelEvent) {
      const cur = latest.current;
      if (hasOverlayOpen() || anyOverlayOpen(document)) return;
      const el = e.target as HTMLElement | null;
      if (!el?.closest?.("#ws-scroll")) return;
      if (!document.querySelector("[data-sb-card]")) return; // 只有分镜页才响应
      // 工作台视图：滚轮不弹视频窗（切镜走胶片条/J/K，右侧面板自己滚）
      if (document.querySelector("[data-sb-workbench]")) return;
      const t = el.closest("input,textarea,select,[contenteditable]");
      if (t) return;
      if (e.deltaY <= 12) return; // 只认向下的滚动
      const now = Date.now();
      if (now - last < 600) return;
      const shots = cur.shots;
      if (shots.length === 0) return;
      e.preventDefault();
      last = now;
      // 从当前选中镜往后找第一个有视频的镜
      const start = Math.max(0, shots.findIndex((s) => String(s.id) === cur.selId));
      for (let i = start + 1; i < shots.length; i++) {
        const s = shots[i];
        const video = String(s.video_path ?? "").trim();
        if (!video) continue;
        cur.setSelId(String(s.id));
        scrollShotIntoView(String(s.id));
        const indexNo = Number(s.index_no);
        cur.setVideoOpen({
          src: assetUrl(video),
          title: `镜头 ${indexNo} · 视频预览`,
          shotId: String(s.id),
          indexNo,
          autoPlay: true,
        });
        return;
      }
      toast({ tone: "info", text: "后面的镜头还没有视频，先批量生视频再滚轮预览" });
    }
    window.addEventListener("wheel", onWheel, { passive: false });
    return () => window.removeEventListener("wheel", onWheel);
  }, []);
}
