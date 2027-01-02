/**
 * 视频预览（从 StoryboardView 外提）。
 *
 * 2026-12-23 重做：原来是一个 Modal + 原生播放器 + 一行绝对路径，换镜要关掉重开。
 * 现在同一弹窗内：16:9 播放区 → 底部胶片条（点选 / ← → 切镜）→ 右侧「这条视频用了什么」事实栏。
 * 事实栏读后端 shot_video_refs，与真实请求同源。
 */
import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button, Modal, toast } from "../ui";
import { api, isTauri, type Shot } from "../../lib/api";
import { useSelectionTick } from "../../lib/modelSelector";
import { VideoPlayer } from "./VideoPlayer";
import { VideoCover } from "./VideoCover";
import { cn } from "../../lib/utils";

type RefFact = {
  mode: string;
  channel: string;
  model: string;
  ref_supported: boolean;
  deprecated?: boolean;
  limit: number;
  used: number;
  configured?: number;
  frames_sent?: number;
  refs_sent?: number;
  note?: string;
  refs: { path: string; kind: "cast" | "scene" | "prop"; label: string; order: number; used: boolean; sent?: boolean }[];
};

/** 视频预览（从 StoryboardView 外提）：播放镜头已生成的视频产物，可直接跳任务面板。 */
export interface VideoPreviewModalProps {
  videoOpen: { src: string; title: string; shotId?: string; indexNo?: number; autoPlay?: boolean } | null;
  setVideoOpen: (v: { src: string; title: string; shotId?: string; indexNo?: number; autoPlay?: boolean } | null) => void;
  /** 保留入参兼容既有调用方；底部任务按钮已按用户要求撤掉（2026-12-28） */
  refreshTasks?: () => void;
  setTaskOpen?: (open: boolean) => void;
  assetUrl: (p?: string | null) => string;
  /** 有视频的镜头列表：用于胶片条与前后切镜 */
  shots?: Shot[];
}

export function VideoPreviewModal(props: VideoPreviewModalProps) {
  const { videoOpen, setVideoOpen, assetUrl, shots } = props;
  const list = (shots ?? []).filter((s) => String(s.video_path ?? "").trim() !== "");
  const curId = String(videoOpen?.shotId ?? "");
  const at = list.findIndex((s) => String(s.id) === curId);
  const tick = useSelectionTick();
  const [fact, setFact] = useState<RefFact | null>(null);
  /** 影院模式：弹窗占满视口、播放器撑高，右侧事实栏收起（审片用） */
  const [cinema, setCinema] = useState(false);
  useEffect(() => {
    if (!videoOpen) setCinema(false);
  }, [videoOpen?.shotId]);

  // 参考事实：与后端取材同源
  useEffect(() => {
    let alive = true;
    setFact(null);
    if (!curId) return;
    void api
      .shotVideoRefs(curId)
      .then((r) => {
        if (alive) setFact(r as unknown as RefFact);
      })
      .catch(() => {
        if (alive) setFact(null);
      });
    return () => {
      alive = false;
    };
  }, [curId, tick]);

  const go = (delta: number) => {
    if (list.length < 2 || at < 0) return;
    const next = list[(at + delta + list.length) % list.length];
    setVideoOpen({
      src: assetUrl(next.video_path),
      title: `镜头 ${String(next.index_no)} · 视频预览`,
      shotId: String(next.id),
      indexNo: Number(next.index_no),
    });
  };

  // ← → 切镜（Esc 由 Modal 自己处理）
  useEffect(() => {
    if (!videoOpen) return;
    const onKey = (e: KeyboardEvent) => {
      // ← → 留给播放器快进快退；切镜用 Shift + ← →
      if (e.shiftKey && e.key === "ArrowLeft") {
        e.preventDefault();
        go(-1);
      } else if (e.shiftKey && e.key === "ArrowRight") {
        e.preventDefault();
        go(1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoOpen?.shotId, at, list.length]);

  const usedRefs = (fact?.refs ?? []).filter((r) => r.sent ?? r.used);
  const refsSent = fact?.refs_sent ?? usedRefs.length;
  const framesSent = fact?.frames_sent ?? Math.max(0, (fact?.used ?? 0) - refsSent);

  return (
    // 2026-12-28 用户拍板：播放界面一屏展示、不进滚动条；底部「关闭/任务」按钮撤掉
    // （标题栏右上角已有关闭，任务面板走侧栏/顶部入口，弹窗里不放乱七八糟的按钮）。
    <Modal
      open={!!videoOpen}
      size={cinema ? "screen" : "full"}
      title={videoOpen?.title ?? "视频预览"}
      onClose={() => setVideoOpen(null)}
      bodyClassName="!p-2 !overflow-hidden"
    >
      {videoOpen ? (
        <div className={cn("flex h-full min-h-0 gap-3", cinema ? "flex-col items-center" : "flex-row")}>
          {/* 胶片条挪到左侧竖排（2026-12-28 用户拍板）：影院模式收起 */}
          {!cinema && list.length > 0 ? (
            <div className="flex w-[4.5rem] shrink-0 flex-col gap-1 overflow-y-auto pr-0.5">
              {list.map((s) => {
                const on = String(s.id) === curId;
                return (
                  <button
                    key={String(s.id)}
                    type="button"
                    onClick={() =>
                      setVideoOpen({
                        src: assetUrl(s.video_path),
                        title: `镜头 ${String(s.index_no)} · 视频预览`,
                        shotId: String(s.id),
                        indexNo: Number(s.index_no),
                      })
                    }
                    className={cn(
                      "f2-focus relative aspect-video w-full shrink-0 overflow-hidden rounded border",
                      on ? "border-ember-500" : "border-ink-700 hover:border-ink-500",
                    )}
                    title={`切到第 ${String(s.index_no)} 镜`}
                  >
                    {/* 胶片条只列已生成视频的镜：封面取真实视频首帧，不用静帧冒充 */}
                    <VideoCover videoPath={s.video_path} compact />
                    <span className="absolute inset-x-0 bottom-0 bg-ink-950/70 text-center text-micro text-ink-300">
                      {String(s.index_no)} 镜
                    </span>
                  </button>
                );
              })}
            </div>
          ) : null}
          {/* 2026-12-28 用户拍板：预览口固定 16:9 并整体按视口高度封顶，不许把视频拉到超大
              （上一版 min-h-0 flex-1 让竖视频把画面撑爆、控制条被顶出视野）。
              aspect-video + max-h：弹窗多宽，预览口就 16:9 多宽，且高度不超屏。 */}
          <div
            className={cn(
              "mx-auto flex w-full min-w-0 flex-col",
              cinema ? "max-w-[min(1400px,100%)]" : "flex-1",
            )}
            style={{ maxWidth: "calc((88vh - 130px) * 16 / 9)" }}
          >
            <div className="mb-1.5 flex shrink-0 items-center gap-2">
              <Button
                size="sm"
                variant={cinema ? "primary" : "ghost"}
                onClick={() => setCinema((c) => !c)}
                title={cinema ? "退出影院模式" : "影院模式：播放器占满整屏，隐藏侧栏"}
              >
                {cinema ? "退出影院" : "影院模式"}
              </Button>
              <span className="text-note text-ink-300">
                {videoOpen.indexNo != null ? `第 ${videoOpen.indexNo} 镜` : "当前镜头"}
              </span>
              {list.length > 1 && at >= 0 ? (
                <span className="text-micro text-ink-500 tabular-nums">
                  {at + 1} / {list.length} 个已生成视频的镜
                </span>
              ) : null}
              <span className="flex-1" />
              <Button
                size="sm"
                variant="ghost"
                onClick={() => go(-1)}
                disabled={list.length < 2 || at < 0}
                title="上一镜（Shift + ←）"
              >
                <ChevronLeft size={13} /> 上一镜
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => go(1)}
                disabled={list.length < 2 || at < 0}
                title="下一镜（Shift + →）"
              >
                下一镜 <ChevronRight size={13} />
              </Button>
            </div>

            {/* 独立窗口在 Tauri v2 + Windows 上白屏（webview 未初始化），已摘除入口，见
                docs/F2Studio_小白走查与首屏剔除清单_20261227.md 的「播放器」一节。
                大屏审片走播放器自带的全屏 / 画中画。 */}
            <VideoPlayer
              src={videoOpen.src}
              fullHeight
              autoPlay={!!videoOpen.autoPlay}
              className="min-h-0 flex-1"
              onError={() =>
                toast({
                  text: "这个视频文件打不开（可能已被移动或格式不受支持）：重新提交视频任务即可",
                  tone: "err",
                  ttl: 8000,
                })
              }
            />

          </div>

          {/* 右侧事实栏：这条视频到底用了什么（影院模式隐藏） */}
          <aside className={cinema ? "hidden" : "flex min-w-0 flex-col gap-2 rounded border border-ink-800 bg-ink-950/40 p-2"}>
            <div className="text-micro font-medium tracking-wider text-ink-500">这条视频用了什么</div>
            {fact ? (
              <>
                <div className="flex justify-between gap-2 text-micro">
                  <span className="text-ink-500">通道</span>
                  <span className="min-w-0 truncate text-ink-200">{fact.channel || "—"}</span>
                </div>
                <div className="flex justify-between gap-2 text-micro">
                  <span className="text-ink-500">模型</span>
                  <span className="min-w-0 truncate text-ink-200">{fact.model || "—"}</span>
                </div>
                <div className="flex justify-between gap-2 text-micro">
                  <span className="text-ink-500">参考模式</span>
                  <span className={fact.used > 0 ? "text-emerald-400/90" : "text-ink-300"}>
                    {fact.used > 0 ? `reference_images（上限 ${fact.limit}）` : "text_only"}
                  </span>
                </div>
                <div className="flex justify-between gap-2 text-micro">
                  <span className="text-ink-500">资产参考图</span>
                  <span className="tabular-nums text-ink-200">{refsSent} 张</span>
                </div>
                <div className="flex justify-between gap-2 text-micro">
                  <span className="text-ink-500">首/尾帧</span>
                  <span className="tabular-nums text-ink-200">{framesSent} 张</span>
                </div>
                <div className="flex justify-between gap-2 text-micro">
                  <span className="text-ink-500">合计</span>
                  <span className="tabular-nums text-ink-200">{fact.used} 张</span>
                </div>
                {fact.note ? (
                  <div
                    className={cn(
                      "rounded border px-1.5 py-1 text-micro leading-4",
                      fact.ref_supported && !fact.deprecated
                        ? "border-ink-700 text-ink-400"
                        : "border-amber-700/60 text-amber-300/90",
                    )}
                    data-f2-ref-cap-note="1"
                  >
                    {fact.note}
                  </div>
                ) : null}

                {usedRefs.length > 0 ? (
                  <div className="mt-1 flex flex-col gap-1.5">
                    {usedRefs.map((r) => (
                      <div key={r.path} className="flex items-center gap-2 rounded border border-ink-800 bg-ink-900 px-1.5 py-1">
                        <img src={assetUrl(r.path)} alt="" className="h-10 w-10 shrink-0 rounded object-cover" />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-micro text-ink-200">{r.label}</div>
                          <div className="text-micro text-ink-600">第 {r.order} 顺位</div>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="rounded border border-ink-700 px-2 py-1.5 text-micro leading-5 text-ink-400">
                    这一镜没有可用参考，视频只按提示词生成。要锁住人物一致性：先给角色采用参考图，或给本镜出静帧。
                  </div>
                )}
              </>
            ) : (
              <div className="text-micro text-ink-500">{curId ? "正在核对参考…" : "这条视频没有关联镜头记录（早期产物），看不到参考明细"}</div>
            )}
          </aside>
        </div>
      ) : null}
    </Modal>
  );
}
