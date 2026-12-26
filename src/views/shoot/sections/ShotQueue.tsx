/**
 * 分镜制作页 · 区块 3 · 镜头队列表（P3 拆分：只做代码移动）
 *
 * 纯展示，props 进 props 出，无 api 调用。
 */
import {
  Clapperboard,
  Image as ImageIcon,
  Loader2,
  Mic,
} from "lucide-react";
import { isTauri } from "../../../lib/api";
import {
  Badge,
  Button,
  Card,
  EmptyState,
} from "../../../components/ui";
import { RunBar } from "../../../components/RunBar";
import { cn } from "../../../lib/utils";
import { LINE_KEYS, LINE_META, gotoWorkspace, hasPath } from "../shared";
import type { ShootData } from "../useShootData";
import type { ShootActions } from "../useShootActions";
import type { ShootDerived } from "../useShootDerived";

type Props = Pick<ShootData, 
    "assetCount"
    | "avgSec"
    | "busy"
    | "focusId"
    | "focusRing"
    | "lineTab"
    | "now"
    | "onlyPending"
    | "runOfShot"
    | "setLineTab"
    | "setOnlyPending"
    | "shots"
    | "voiceHint"
  > &
  Pick<ShootActions, 
    "openAssets"
    | "probeVoice"
    | "submitImage"
    | "submitVideo"
    | "submitVoice"
  > &
  Pick<ShootDerived, 
    "lineCount"
    | "shotCount"
    | "total"
    | "visibleShots"
  > & {
    /** PRD 7.5：单镜「出图」已收敛到分镜页，这里只做跳转兜底（不传则退回旧行为） */
    onGotoImage?: () => void;
  };

export function ShotQueue(p: Props) {
  const { assetCount, avgSec, busy, focusId, focusRing, lineTab, now, onlyPending, runOfShot, setLineTab, setOnlyPending, shots, voiceHint, openAssets, probeVoice, submitImage, submitVideo, submitVoice, lineCount, shotCount, total, visibleShots, onGotoImage } = p;

  return (
    shotCount === 0 ? (
        <EmptyState
          title="本集还没有镜头"
          desc="分镜制作是出图 / 视频 / 配音的入口，但入口需要镜头：先到分镜页把正文拆成镜头，再回来提交任务。"
          action={
            <Button size="sm" variant="primary" onClick={() => gotoWorkspace("storyboard")}>
              去分镜拆镜
            </Button>
          }
        />
      ) : (
        <Card className="overflow-hidden">
          {/* 产线切换：静帧 / 视频 / 配音。只切「聚焦」，不隐藏行 */}
          <div className="flex flex-wrap items-center gap-2 bg-ink-850 px-3 py-2">
            <div className="flex items-center gap-1 rounded-card bg-ink-800 p-0.5" role="tablist" aria-label="产线">
              {LINE_KEYS.map((k) => {
                const meta = LINE_META[k];
                const c = lineCount[k];
                const on = lineTab === k;
                return (
                  <button
                    key={k}
                    type="button"
                    role="tab"
                    aria-selected={on}
                    title={meta.title}
                    className={cn(
                      "f2-focus flex items-center gap-1.5 rounded-md px-3 py-1.5 text-body font-medium transition-colors",
                      on ? "bg-ink-700 text-ink-100" : "text-ink-500 hover:bg-ink-700/50 hover:text-ink-200",
                    )}
                    onClick={() => setLineTab(k)}
                  >
                    {k === "image" ? <ImageIcon size={13} /> : k === "video" ? <Clapperboard size={13} /> : <Mic size={13} />}
                    {meta.label}
                    <span className={cn("tabular-nums text-micro", on ? "text-ember-300" : "text-ink-600")}>
                      {c.done}/{c.total}
                    </span>
                  </button>
                );
              })}
            </div>
            <label className="mb-1.5 ml-auto flex cursor-pointer items-center gap-1.5 text-micro text-ink-400">
              <input
                type="checkbox"
                className="accent-ember-500"
                checked={onlyPending}
                onChange={(e) => setOnlyPending(e.target.checked)}
                title="勾上只看当前产线还欠产物的镜头；取消勾选看本集全部镜头"
              />
              只看该产线待办
            </label>
          </div>
          {/* 当前产线一句说明：门控与代价写在页面上，不藏进 tooltip */}
          <div className="px-3 py-1.5 text-micro leading-5 text-ink-500">
            <span className="text-ink-600">门控：</span>
            {LINE_META[lineTab].desc}
          </div>
          <table className="w-full text-body">
            <thead className="bg-ink-800 text-micro text-ink-500">
              <tr>
                <th className="w-[56px] px-3 py-2 text-left font-medium">镜号</th>
                <th className="px-3 py-2 text-left font-medium">画面描述</th>
                <th className={cn("w-[104px] px-3 py-2 text-left font-medium", lineTab === "image" ? "text-ember-300" : "text-ink-600")}>
                  出图
                </th>
                <th className={cn("w-[92px] px-3 py-2 text-left font-medium", lineTab === "video" ? "text-ember-300" : "text-ink-600")}>
                  视频
                </th>
                <th className={cn("w-[92px] px-3 py-2 text-left font-medium", lineTab === "voice" ? "text-ember-300" : "text-ink-600")}>
                  配音
                </th>
                <th className="px-3 py-2 text-right font-medium">操作</th>
              </tr>
            </thead>
            <tbody>
              {visibleShots.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-6">
                    <EmptyState
                      title="本产线没有待办镜头"
                      desc={
                        lineCount[lineTab].total === 0 && lineTab === "voice"
                          ? "本集还没有镜头填台词，配音产线暂时没有可提交的镜头。"
                          : `「${LINE_META[lineTab].label}」产线已全部产出。取消「只看该产线待办」可查看全部 ${shots.length} 镜。`
                      }
                      action={
                        <Button size="sm" variant="ghost" onClick={() => setOnlyPending(false)}>
                          查看全部镜头
                        </Button>
                      }
                    />
                  </td>
                </tr>
              ) : null}
              {visibleShots.map((s) => {
                const sid = String(s.id);
                const imgBusy = busy.has(`image:${sid}`);
                const vidBusy = busy.has(`video:${sid}`);
                const ttsBusy = busy.has(`tts:${sid}`);
                const draft = Number(s.image_draft ?? 0) === 1;
                const hasImg = hasPath(s.image_path);
                const hasVid = hasPath(s.video_path);
                const hasAudio = hasPath(s.audio_path);
                const hasLine = String(s.dialogue ?? "").trim() !== "";
                const hinted = assetCount[sid];
                const focused = focusRing && focusId === sid;
                const desc = String(s.description ?? "").replace(/\s+/g, " ").trim();
                return (
                  <tr
                    key={sid}
                    id={`shoot-shot-${sid}`}
                    className={cn(
                      "align-top hover:bg-ink-850/60",
                      focused && "bg-ember-500/12",
                    )}
                  >
                    <td className="px-3 py-2 font-mono text-ink-300">{String(Number(s.index_no)).padStart(2, "0")}</td>
                    <td className="max-w-[420px] px-3 py-2 text-ink-400">
                      <div className="truncate" title={desc}>
                        {desc ? (desc.length > 30 ? `${desc.slice(0, 30)}…` : desc) : "（未填画面描述）"}
                      </div>
                      {hasLine ? (
                        <div className="mt-0.5 truncate text-micro text-ink-600" title={String(s.dialogue ?? "")}>
                          台词：{String(s.dialogue ?? "")}
                        </div>
                      ) : null}
                      {runOfShot(sid) ? (
                        <RunBar
                          job={runOfShot(sid)}
                          avgSec={avgSec}
                          now={now}
                          className="mt-1 max-w-[240px]"
                          verb="执行中"
                        />
                      ) : null}
                    </td>
                    <td className={cn("px-3 py-2", lineTab === "image" && "bg-ember-500/[0.04]")}>
                      <Badge
                        className={cn(lineTab !== "image" && "opacity-60")}
                        tone={!hasImg ? "neutral" : draft ? "warn" : "ok"}
                        title={draft ? "图为草案（没取到参考图），不进合成" : undefined}
                      >
                        {!hasImg ? "未出图" : draft ? "图为草案" : "已出图"}
                      </Badge>
                    </td>
                    <td className={cn("px-3 py-2", lineTab === "video" && "bg-ember-500/[0.04]")}>
                      <Badge className={cn(lineTab !== "video" && "opacity-60")} tone={hasVid ? "ok" : "neutral"}>
                        {hasVid ? "已生成" : "未生成"}
                      </Badge>
                    </td>
                    <td className={cn("px-3 py-2", lineTab === "voice" && "bg-ember-500/[0.04]")}>
                      <Badge className={cn(lineTab !== "voice" && "opacity-60")} tone={hasAudio ? "ok" : "neutral"}>
                        {hasAudio ? "已配音" : hasLine ? "未配音" : "无台词"}
                      </Badge>
                    </td>
                    <td className="px-3 py-2 text-right whitespace-nowrap">
                      {/* 行内按钮：当前产线那个是主操作（primary），另两个降成 ghost。
                          PRD 7.5：单镜「出图」改跳分镜页（出图主入口），本页不再直接调 imageGenerate；
                          批量出图仍在工具栏（genAllImages），本轮保留。 */}
                      <Button
                        size="sm"
                        variant={lineTab === "image" ? "primary" : "ghost"}
                        className="gap-1"
                        disabled={!isTauri()}
                        title={
                          !isTauri()
                            ? "浏览器预览模式无法跳转分镜页，请在桌面版操作"
                            : onGotoImage
                              ? "去分镜页出图（出图主入口）：单镜出图统一在分镜页完成"
                              : hasImg
                                ? "重新出一版静帧（覆盖当前画面，旧图留在产物候选）"
                                : "按提示词出一张静帧"
                        }
                        onClick={() => {
                          if (onGotoImage) onGotoImage();
                          else void submitImage(s);
                        }}
                      >
                        {imgBusy ? <Loader2 size={12} className="animate-spin" /> : <ImageIcon size={12} />}
                        {imgBusy ? "出图中" : "出图"}
                      </Button>
                      <Button
                        size="sm"
                        variant={lineTab === "video" ? "primary" : "ghost"}
                        className="gap-1"
                        disabled={vidBusy || !isTauri()}
                        title={
                          !isTauri()
                            ? "浏览器预览模式无法提交视频任务，请在桌面版操作"
                            : vidBusy
                              ? "视频任务正在执行（通常最慢），按钮会在回调后恢复"
                              : hasVid
                                ? "重新生成一版视频"
                                : "按生视频提示词生成一段视频"
                        }
                        onClick={() => void submitVideo(s)}
                      >
                        {vidBusy ? <Loader2 size={12} className="animate-spin" /> : <Clapperboard size={12} />}
                        {vidBusy ? "生成中" : "视频"}
                      </Button>
                      <Button
                        size="sm"
                        variant={lineTab === "voice" ? "primary" : "ghost"}
                        className="gap-1"
                        disabled={ttsBusy || !isTauri()}
                        onMouseEnter={() => probeVoice(s)}
                        title={
                          !hasLine
                            ? "这一镜还没有台词，先填台词再提交配音任务"
                            : !isTauri()
                              ? "浏览器预览模式无法调用配音通道，请在桌面版操作"
                              : voiceHint[sid] ?? (hasAudio ? "重新合成一版配音" : "按台词合成配音")
                        }
                        onClick={() => void submitVoice(s)}
                      >
                        {ttsBusy ? <Loader2 size={12} className="animate-spin" /> : <Mic size={12} />}
                        {ttsBusy ? "配音中" : "配音"}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="gap-1"
                        title="这一镜的产物候选：每一版静帧 / 视频 / 音频都在里面，可切换采用哪一版"
                        onClick={() => openAssets(s)}
                      >
                        候选{hinted === undefined ? "" : ` (${hinted})`}
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="flex flex-wrap items-center gap-2 px-3 py-2 text-micro text-ink-600">
            <span>当前显示 {visibleShots.length}/{total} 镜</span>
            <span className="ml-auto">单镜操作会等回调再恢复按钮；批量按 250ms 错峰发车，进度看「任务面板」</span>
          </div>
        </Card>
    )
  );
}
