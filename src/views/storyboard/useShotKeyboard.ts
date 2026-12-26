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
          toast({ tone: "info", text: `第${indexNo}镜还没有画面或视频，先出图再预览` });
          return;
        }
        const at = withImage.findIndex((s) => String(s.id) === String(shot.id));
        cur.setZoom({
          items: withImage.map((s) => ({
            src: assetUrl(String(s.image_path)),
            caption: `第${Number(s.index_no)}镜 · 静帧预览`,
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
}
