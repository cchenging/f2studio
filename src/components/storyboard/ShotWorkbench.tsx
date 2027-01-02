/**
 * ShotWorkbench：分镜「一镜工作台」视图（2026-12-28 第十轮 UX 重做）。
 *
 * 布局：左 = 胶片导航条（16:9 缩略图 + 镜号徽标 + 图/视频状态点，当前镜白框高亮）；
 *       中 = 镜头头卡（镜号 / 镜位 / 状态徽章 / 上下一镜）+ 预览舞台（居中画面 + 比例分段）+ 动作条；
 *       右 = 信息卡（锚点 tab 滚动联动 + ShotControls 分区平铺）。
 * 高度按窗口实测铺满视口，避免底部动作条被裁掉。
 *
 * 2026-12-28 用户拍板的八条 UX 方案在本视图的落点：
 * ③ 胶片条选中 = 白框 + 左白竖条 + 亮投影，未选中 60% 透明度；状态用叠图标（✓图 ▶视频）；
 * ④ 舞台区域滚轮 = 上下切镜（抖音式），带垂直滑动过渡动画，右侧面板滚动不劫持；
 * ⑥⑦ 舞台只占一屏，页面整体不再滚动。
 * 纯展示 + 回调，数据与动作全部由 props 注入（与 ShotListArea 同契约）。
 */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Image as ImageIcon,
  MonitorPlay,
  SlidersHorizontal,
  Video,
  VideoOff,
} from "lucide-react";
import { assetUrl, type Shot } from "../../lib/api";
import { Badge, Button } from "../ui";
import { cn } from "../../lib/utils";
import { badgesOf, type Badge as ShotBadge } from "./shotView";
import { VideoPlayer } from "./VideoPlayer";
import { VideoCover } from "./VideoCover";
import { ShotControls } from "./ShotControls";

const RATIOS: { key: string; label: string }[] = [
  { key: "16/9", label: "16:9" },
  { key: "9/16", label: "9:16" },
  { key: "auto", label: "原始" },
];

const ANCHORS = [
  { id: "wb-sec-tech", label: "镜头" },
  { id: "wb-sec-desc", label: "画面" },
  { id: "wb-sec-refs", label: "参考" },
  { id: "wb-sec-voice", label: "台词声音" },
  { id: "wb-sec-adv", label: "驱动连戏" },
];

export interface ShotWorkbenchProps {
  shots: Shot[];
  selId: string;
  setSelId: (id: string) => void;
  episode: { id: string; script?: unknown } | null;
  chars: any;
  propsList?: { id: string; name: string }[];
  imgBusy: any;
  submitImageTask: any;
  submitVideoTask: any;
  /** 2026-12-28 用户拍板：工作台生视频走免确认直提（后台写回提示词），不再经预览弹窗 */
  onGenVideo?: (s: Shot) => void;
  setVideoOpen: any;
  setEditing: (s: Shot) => void;
  patchShot: (s: Shot, patch: Partial<Shot>) => void;
  openCast: (s: Shot) => void;
  move: (s: Shot, delta: number) => Promise<void> | void;
  removeShot: (s: Shot) => void | Promise<void>;
}

/** 图片预览：按舞台实测尺寸 + 目标比例精确居中，大画面不缩成一团、不留巨型黑边 */
function ImageStage({ src, ratio }: { src: string; ratio: string }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const upd = () => setBox({ w: el.clientWidth, h: el.clientHeight });
    upd();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(upd);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const rv = ratio === "9/16" ? 9 / 16 : ratio === "16/9" ? 16 / 9 : 0;
  const w = rv > 0 && box.h > 0 ? Math.min(box.w, box.h * rv) : 0;
  return (
    <div ref={ref} className="flex h-full w-full items-center justify-center">
      {rv > 0 && w > 0 ? (
        <div
          className="overflow-hidden rounded-xl border border-ink-800 bg-black shadow-[0_18px_60px_rgba(0,0,0,0.55)]"
          style={{ width: w, height: w / rv }}
        >
          <img src={src} alt="" className="h-full w-full object-contain" />
        </div>
      ) : (
        <img
          src={src}
          alt=""
          className="max-h-full max-w-full rounded-xl object-contain shadow-[0_18px_60px_rgba(0,0,0,0.55)]"
        />
      )}
    </div>
  );
}

export function ShotWorkbench(props: ShotWorkbenchProps) {
  const {
    shots, selId, setSelId, episode, chars, propsList, imgBusy,
    submitImageTask, submitVideoTask, onGenVideo, setVideoOpen, setEditing, patchShot, openCast,
  } = props;
  const genVideo = onGenVideo ?? submitVideoTask;

  const at = useMemo(() => {
    const i = shots.findIndex((s) => String(s.id) === String(selId));
    return i >= 0 ? i : 0;
  }, [shots, selId]);
  const shot = shots[at] as Shot | undefined;

  /** ④ 抖音式滚轮切镜：方向锁 + 冷却，避免一格滚轮连跳数镜 */
  const wheelRef = useRef({ lock: 0, y: 0 });
  const [slide, setSlide] = useState<0 | 1 | -1>(0);
  const slideTimer = useRef<number | null>(null);
  const gotoRef = useRef<(delta: number) => void>(() => undefined);
  /** 挂载即通知 WorkspaceMain 锁定一屏（默认视图就是工作台，进页不切视图也要生效） */
  useEffect(() => {
    try {
      window.dispatchEvent(new CustomEvent("f2-sb-view", { detail: "workbench" }));
    } catch {
      /* noop */
    }
    return () => {
      try {
        window.dispatchEvent(new CustomEvent("f2-sb-view", { detail: "" }));
      } catch {
        /* noop */
      }
    };
  }, []);
  const flashSlide = (dir: 1 | -1) => {
    setSlide(dir);
    if (slideTimer.current) window.clearTimeout(slideTimer.current);
    slideTimer.current = window.setTimeout(() => setSlide(0), 260);
  };
  useEffect(() => () => { if (slideTimer.current) window.clearTimeout(slideTimer.current); }, []);

  /** 高度铺满视口：按元素顶部位置实测，保证底部动作条始终在屏内 */
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [fillH, setFillH] = useState(0);
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const calc = () => {
      const top = el.getBoundingClientRect().top;
      setFillH(Math.max(520, Math.floor(window.innerHeight - top - 14)));
    };
    calc();
    window.addEventListener("resize", calc);
    return () => window.removeEventListener("resize", calc);
  }, []);

  const selRef = useRef<string>("");
  useEffect(() => {
    if (shot && String(shot.id) !== selRef.current) {
      selRef.current = String(shot.id);
      document
        .querySelector(`[data-wb-film="${CSS.escape(String(shot.id))}"]`)
        ?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }, [shot?.id]);

  const goto = (delta: number) => {
    const next = shots[at + delta];
    if (next) setSelId(String(next.id));
  };
  /** 滚轮切镜入口：累计滚动量 + 冷却防连跳；越界不动 */
  gotoRef.current = (dir: number) => {
    const target = at + dir;
    if (target < 0 || target >= shots.length) return;
    const now = Date.now();
    if (now < wheelRef.current.lock) return;
    const sdir = dir > 0 ? 1 : -1;
    if (sdir !== (wheelRef.current.y > 0 ? 1 : wheelRef.current.y < 0 ? -1 : 0)) wheelRef.current.y = 0;
    wheelRef.current.y += dir;
    if (Math.abs(wheelRef.current.y) < 2) return;
    wheelRef.current.y = 0;
    wheelRef.current.lock = now + 320;
    flashSlide(sdir as 1 | -1);
    setSelId(String(shots[target].id));
  };
  useEffect(() => {
    const onWheel = (e: WheelEvent) => {
      const el = rootRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) return;
      // 右栏信息面板内滚动优先：滚轮落在右侧面板里时不切镜
      const t = e.target as HTMLElement | null;
      if (t?.closest?.("[data-wb-info]")) return;
      e.preventDefault();
      gotoRef.current(e.deltaY > 0 ? 1 : -1);
    };
    const el = rootRef.current;
    el?.addEventListener("wheel", onWheel, { passive: false });
    return () => el?.removeEventListener("wheel", onWheel);
  }, [at, shots]);

  // J/K 上下镜由全局 useShotKeyboard 承担（lib/shotKeyboard.ts），这里不重复绑
  const [ratio, setRatio] = useState("16/9");
  /** 右栏滚动联动：当前看到的分区高亮对应锚点 tab */
  const [activeAnchor, setActiveAnchor] = useState(ANCHORS[0].id);
  const infoRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const box = infoRef.current;
    if (!box) return;
    const onScroll = () => {
      const line = box.getBoundingClientRect().top + 64;
      let cur = ANCHORS[0].id;
      for (const a of ANCHORS) {
        const el = document.getElementById(a.id);
        if (el && el.getBoundingClientRect().top <= line) cur = a.id;
      }
      setActiveAnchor(cur);
    };
    onScroll();
    box.addEventListener("scroll", onScroll, { passive: true });
    return () => box.removeEventListener("scroll", onScroll);
  }, [shot?.id]);
  if (!shot) return null;

  const hasVideo = String(shot.video_path ?? "").trim() !== "";
  const hasImage = String(shot.image_path ?? "").trim() !== "";
  const busy = !!imgBusy[String(shot.id)];
  const badges: ShotBadge[] = badgesOf(shot, episode as any);
  const dur = Number(shot.duration_sec ?? 0);

  return (
    <div
      ref={rootRef}
      className="flex gap-3"
      style={{ height: fillH > 0 ? fillH : "calc(100vh - 190px)", minHeight: 520 }}
      data-sb-workbench
    >
      {/* 左：胶片导航条 */}
      <div
        className="flex w-[7.25rem] shrink-0 flex-col gap-1.5 overflow-y-auto rounded-xl border border-ink-800/60 bg-ink-900/50 p-1.5"
        data-wb-filmbar
      >
        {shots.map((s, i) => {
          const on = String(s.id) === String(shot.id);
          const img = String(s.image_path ?? "").trim() !== "";
          const vid = String(s.video_path ?? "").trim() !== "";
          return (
            <button
              key={String(s.id)}
              type="button"
              data-wb-film={String(s.id)}
              onClick={() => setSelId(String(s.id))}
              className={cn(
                "f2-focus group relative aspect-video w-full shrink-0 overflow-hidden rounded-md border transition-all",
                on
                  ? "border-ink-100 opacity-100 shadow-[0_0_0_1px_rgba(232,232,232,0.5),0_6px_18px_rgba(0,0,0,0.55)]"
                  : "border-ink-800/70 opacity-60 hover:border-ink-500 hover:opacity-100",
              )}
              title={`第 ${i + 1} 镜 · ${String(s.shot_size ?? "")}`}
            >
              {on ? (
                <span className="absolute left-0 top-0 z-10 h-full w-[3px] rounded-r bg-ink-100" />
              ) : null}
              {/* 胶片条就是视频封面槽：无视频统一「未生成视频」，不放分镜静帧 */}
              <VideoCover videoPath={s.video_path} compact />
              <span
                className={cn(
                  "absolute left-1 top-1 rounded px-1 font-mono text-[10px] leading-4 tabular-nums",
                  on ? "bg-ink-100 font-semibold text-ink-950" : "bg-ink-950/75 text-ink-300",
                )}
              >
                {String(s.index_no).padStart(2, "0")}
              </span>
              {vid ? (
                <span className="absolute bottom-1 right-1 flex items-center rounded bg-ink-950/75 p-0.5 text-sky-300" title="有视频">
                  <svg width="9" height="9" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M8 5v14l11-7z" />
                  </svg>
                </span>
              ) : null}
              {!img && !vid ? (
                <span className="absolute bottom-1 right-1 flex items-center rounded bg-ink-950/75 p-0.5 text-ink-500" title="缺图">
                  <ImageIcon size={9} />
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      {/* 中：头卡 + 舞台 + 动作条 */}
      <div className="flex min-w-0 flex-1 flex-col gap-2.5">
        {/* 镜头头卡 */}
        <div className="flex h-12 shrink-0 items-center gap-2.5 rounded-xl border border-ink-800/60 bg-ink-900/50 px-4">
          <span className="font-mono text-xl font-semibold leading-none tabular-nums tracking-tight text-ink-100">
            {String(shot.index_no).padStart(2, "0")}
          </span>
          <span className="h-5 w-px bg-ink-700" />
          <span className="truncate text-note text-ink-300">
            第 {at + 1} / {shots.length} 镜
          </span>
          {String(shot.shot_size ?? "").trim() ? (
            <span className="text-note text-ink-500">{String(shot.shot_size)}</span>
          ) : null}
          {dur > 0 ? (
            <span className="font-mono text-note tabular-nums text-ink-500">{dur.toFixed(1)}s</span>
          ) : null}
          {badges.map((b, i) => (
            <Badge key={`${b.kind}-${i}`} tone={b.tone === "ok" ? "ok" : b.tone === "warn" ? "warn" : "neutral"} title={b.title}>
              {b.text}
            </Badge>
          ))}
          <span className="flex-1" />
          <div className="flex shrink-0 items-center gap-1">
            <Button size="sm" variant="ghost" onClick={() => goto(-1)} disabled={at <= 0} title="上一镜（K）" className="text-ink-300">
              <ChevronLeft size={15} /> 上一镜
            </Button>
            <Button size="sm" variant="ghost" onClick={() => goto(1)} disabled={at >= shots.length - 1} title="下一镜（J）" className="text-ink-300">
              下一镜 <ChevronRight size={15} />
            </Button>
          </div>
        </div>

        {/* 预览舞台：画面卡片居中悬浮，不垫静帧模糊层（避免静帧与视频不一致） */}
        <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-ink-800/60 bg-[#0a0a0a]">
          <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(60%_60%_at_50%_45%,rgba(255,255,255,0.035),transparent_70%)]" />
          {/* 顶部细条：比例分段贴舞台卡右上角对齐 */}
          <div className="relative flex shrink-0 items-center justify-end px-3 pt-2.5">
            <div className="flex items-center gap-0.5 rounded-lg border border-ink-800 bg-ink-950/70 p-0.5">
              {RATIOS.map((r) => (
                <button
                  key={r.key}
                  type="button"
                  onClick={() => setRatio(r.key)}
                  className={cn(
                    "f2-focus rounded-md px-2 py-0.5 text-micro tabular-nums transition-colors",
                    ratio === r.key
                      ? "bg-ink-100 font-medium text-ink-950"
                      : "text-ink-400 hover:text-ink-100",
                  )}
                >
                  {r.label}
                </button>
              ))}
            </div>
          </div>
          <div className="relative min-h-0 flex-1 px-4 pb-4 pt-2">
            <div
              className={cn(
                "h-full w-full transition-transform duration-200 ease-out",
                slide === 1 ? "-translate-y-2 opacity-60" : slide === -1 ? "translate-y-2 opacity-60" : "",
              )}
            >
              {hasVideo ? (
                <VideoPlayer
                  key={String(shot.id)}
                  src={assetUrl(shot.video_path)}
                  ratio={ratio}
                  className="h-full w-full [&>div.group]:rounded-lg [&>div.group]:border-ink-700/70 [&>div.group]:shadow-[0_8px_40px_rgba(0,0,0,0.55)]"
                />
              ) : (
                /* 主舞台是视频预览槽：没视频就明确「未生成视频」，不拿分镜静帧顶替 */
                <div className="flex h-full w-full items-center justify-center" data-sb-video-empty="1">
                  <div className="flex aspect-video w-1/2 max-w-[340px] flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-ink-700 bg-ink-900/30 text-ink-500">
                    <VideoOff size={20} className="text-ink-600" />
                    <span className="text-note">未生成视频</span>
                    <span className="text-micro text-ink-600">点下方「生视频」按资产参考生成</span>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* 分镜静帧独立展示区：与视频封面严格分开，标明来源与状态 */}
        {hasImage && !hasVideo ? (
          <div className="flex shrink-0 items-center gap-3 rounded-lg border border-ink-800 bg-ink-900/50 px-2.5 py-2" data-sb-static-frame="1">
            <div className="h-16 w-28 shrink-0 overflow-hidden rounded border border-ink-800 bg-black">
              <ImageStage src={assetUrl(shot.image_path)} ratio="16/9" />
            </div>
            <div className="min-w-0 flex-1 text-micro leading-5">
              <div className="font-medium text-ink-200">分镜静帧（非视频封面）</div>
              <div className="truncate text-ink-500">来源：出图任务 / 候选采用（shot.image_path，非视频产物）</div>
              <div className="text-ink-400">
                状态：{Number(shot.image_draft ?? 0) === 1 ? "草案（没取到参考图，不进合成）" : "已采用"} · 合成时无视频才用它按时长补画面
              </div>
            </div>
          </div>
        ) : null}

        {/* 动作条 */}
        <div className="flex shrink-0 items-center justify-center gap-2">
          <Button
            variant={hasVideo ? "outline" : "primary"}
            className="min-w-[118px] gap-1.5"
            onClick={() => genVideo(shot)}
            title="按本镜资产参考生视频（不弹窗直提，后台写回提示词）"
          >
            <Video size={14} /> {hasVideo ? "重新生视频" : "生视频"}
          </Button>
          <Button
            className="min-w-[86px] gap-1.5"
            onClick={() => submitImageTask(shot)}
            disabled={busy}
            title="按当前描述出这一镜的画面"
          >
            <ImageIcon size={14} /> {busy ? "出图中…" : "出图"}
          </Button>
          <Button
            className="gap-1.5"
            disabled={!hasVideo}
            onClick={() =>
              hasVideo
                ? setVideoOpen({
                    src: assetUrl(shot.video_path),
                    title: `镜头 ${String(shot.index_no)} · 视频预览`,
                    shotId: String(shot.id),
                    indexNo: Number(shot.index_no),
                  })
                : undefined
            }
            title="在大播放器里看本镜视频（滚轮可切镜）"
          >
            <MonitorPlay size={14} /> 大播放器
          </Button>
          <Button
            variant="ghost"
            className="gap-1.5 text-ink-300"
            onClick={() => setEditing(shot)}
            title="提示词、技术字段、变更台账"
          >
            <SlidersHorizontal size={14} /> 高级详情
          </Button>
        </div>
      </div>

      {/* 右：信息卡（滚轮落在面板内时滚动面板，不触发切镜） */}
      <div data-wb-info className="flex w-[26rem] shrink-0 flex-col overflow-hidden rounded-xl border border-ink-800/60 bg-ink-900/50">
        <div className="flex shrink-0 items-center gap-1 border-b border-ink-800/70 px-2 pt-1">
          {ANCHORS.map((a) => (
            <button
              key={a.id}
              type="button"
              className={cn(
                "f2-focus -mb-px rounded-t-md px-2.5 py-2 text-micro transition-colors",
                activeAnchor === a.id
                  ? "border-b-2 border-ink-100 font-medium text-ink-100"
                  : "border-b-2 border-transparent text-ink-500 hover:text-ink-200",
              )}
              onClick={() => {
                document.getElementById(a.id)?.scrollIntoView({ behavior: "smooth", block: "start" });
                setActiveAnchor(a.id);
              }}
            >
              {a.label}
            </button>
          ))}
        </div>
        <div ref={infoRef} className="min-h-0 flex-1 overflow-y-auto p-3.5">
          <ShotControls
            shot={shot}
            index={at}
            shots={shots as any}
            characters={chars}
            propOptions={propsList}
            onPatch={(patch) => void patchShot(shot, patch)}
            onOpenAssets={() => openCast(shot)}
          />
        </div>
      </div>
    </div>
  );
}
