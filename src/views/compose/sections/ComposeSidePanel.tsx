/**
 * 合成页右段：合成参数（音色 / 语速 / BGM / 转场 / 字幕 / 合成按钮）+ 音频来源。
 * 「音画同步」的聚焦落点即本卡。渲染区：props 进 props 出，不直接调用 api。
 */
import { Clapperboard, FolderOpen, Square } from "lucide-react";
import type { Dispatch, SetStateAction } from "react";
import { isTauri, type ComposeResult } from "../../../lib/api";
import { pickAudioFile } from "../../../lib/pickFile";
import { Badge, Button, Card, Field, Input, Select } from "../../../components/ui";
import { BlockedHint } from "../../../components/BlockedHint";
import { cn } from "../../../lib/utils";
import type { ComposeOpts } from "../shared";
import { EXPORT_SPECS, type ExportProfile } from "../../../lib/exportProfile";
import type { AnchorRef } from "./ComposeStage";
import { ProcessExportCard } from "./ProcessExportCard";

export interface ComposeSidePanelProps {
  controlAnchor: AnchorRef;
  flash: "audio" | "final" | null;
  opts: ComposeOpts;
  setOpts: Dispatch<SetStateAction<ComposeOpts>>;
  bgmAssets: { id: string; name?: string | null; path?: string | null }[];
  blockReason: string | null;
  planBlocked: boolean;
  busy: boolean;
  episodeIndex: number | null;
  activeCount: number;
  total: number;
  readyCount: number;
  imagedCount: number;
  runCompose: () => Promise<void>;
  cancelCompose: () => Promise<void>;
  result: ComposeResult | null;
}

export function ComposeSidePanel({
  controlAnchor,
  flash,
  opts,
  setOpts,
  bgmAssets,
  blockReason,
  planBlocked,
  busy,
  episodeIndex,
  activeCount,
  total,
  readyCount,
  imagedCount,
  runCompose,
  cancelCompose,
  result,
}: ComposeSidePanelProps) {
  return (
    <div className="space-y-3">
      <div ref={controlAnchor} className="h-0" aria-hidden="true" />
      <Card className={cn("space-y-2.5 p-3", flash === "audio" && "bg-ember-500/12")}>
        <div className="text-micro font-medium text-ink-300">合成参数</div>
        <Field label="导出规格">
          <Select
            className="h-7 w-full text-micro"
            value={opts.profile}
            onChange={(e) => setOpts((o) => ({ ...o, profile: e.target.value as ExportProfile }))}
            title="决定成片的分辨率与帧率；预览版出得快，成片版可发布"
          >
            {EXPORT_SPECS.map((s) => (
              <option key={s.key} value={s.key}>
                {s.label} · {s.width}×{s.height} · {s.note}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="配音音色">
          <Input value={opts.voice} onChange={(e) => setOpts((o) => ({ ...o, voice: e.target.value }))} />
        </Field>
        <Field label={`语速 ${opts.rate.toFixed(2)}x`}>
          <input type="range" min={0.5} max={2} step={0.05} value={opts.rate} onChange={(e) => setOpts((o) => ({ ...o, rate: Number(e.target.value) }))} className="w-full accent-ember-500" />
        </Field>
        <Field label={`BGM 音量 ${Math.round(opts.bgmVolume * 100)}%`}>
          <input type="range" min={0} max={1} step={0.05} value={opts.bgmVolume} onChange={(e) => setOpts((o) => ({ ...o, bgmVolume: Number(e.target.value) }))} className="w-full accent-ember-500" />
        </Field>
        <Field label="BGM（从素材库选，或手填路径；留空不混）">
          <Select
            className="mb-1.5 h-7 w-full text-micro"
            value={bgmAssets.some((a) => String(a.id) === opts.bgmPath) ? opts.bgmPath : ""}
            onChange={(e) => setOpts((o) => ({ ...o, bgmPath: e.target.value }))}
            title={bgmAssets.length === 0 ? "素材库为空，去美术页「道具」导入（若支持）" : "选一条素材库里的 BGM（写入素材 id，合成时解析成路径）"}
          >
            <option value="">
              {bgmAssets.length === 0 ? "素材库为空，去美术页导入" : "（不使用素材库）"}
            </option>
            {bgmAssets.map((m) => (
              <option key={String(m.id)} value={String(m.id)}>
                {String(m.name ?? m.path ?? m.id)}
              </option>
            ))}
          </Select>
          <div className="flex items-center gap-1.5">
            <Input
              className="flex-1"
              placeholder="D:\\music\\bgm.mp3"
              value={opts.bgmPath}
              onChange={(e) => setOpts((o) => ({ ...o, bgmPath: e.target.value }))}
            />
            <Button
              size="sm"
              variant="outline"
              title="用系统文件选择框挑一个音频文件"
              onClick={() =>
                void (async () => {
                  const f = await pickAudioFile("选择 BGM");
                  if (f) setOpts((o) => ({ ...o, bgmPath: f }));
                })()
              }
            >
              选择文件…
            </Button>
          </div>
        </Field>
        <Field label="转场">
          <Select value={opts.transition} onChange={(e) => setOpts((o) => ({ ...o, transition: e.target.value as ComposeOpts["transition"] }))}>
            <option value="cut">硬切</option>
            <option value="fade">淡入淡出</option>
          </Select>
        </Field>
        <Field label="字幕格式">
          <Select value={opts.subtitleStyle} onChange={(e) => setOpts((o) => ({ ...o, subtitleStyle: e.target.value as ComposeOpts["subtitleStyle"] }))}>
            <option value="srt">标准字幕</option>
            <option value="ass">特效字幕</option>
          </Select>
        </Field>
        <div className="flex items-center justify-between rounded px-2 py-1.5 bg-ink-850">
          <span className="text-micro text-ink-300">字幕合成进画面</span>
          <input type="checkbox" checked={opts.subtitle} onChange={(e) => setOpts((o) => ({ ...o, subtitle: e.target.checked }))} className="accent-ember-500" />
        </div>
        <div className="flex items-center justify-between rounded px-2 py-1.5 bg-ink-850">
          <span className="text-micro text-ink-300">混入配音</span>
          <input type="checkbox" checked={opts.includeVoice} onChange={(e) => setOpts((o) => ({ ...o, includeVoice: e.target.checked }))} className="accent-ember-500" />
        </div>
        <div className="space-y-1.5 pt-2">
          {/* P0 禁用原因内联：灰掉时把具体原因写在按钮上方（plan 还没拉到时不误伤） */}
          <BlockedHint reason={blockReason} truncate />
          {/* 合成中：主按钮换成「取消合成」。取消只停后续阶段，已烧好的片段与已完成产物保留 */}
          {busy ? (
            <Button
              variant="danger"
              className="w-full"
              title="停止这次合成：当前阶段收尾后不再继续，已生成的镜头片段保留"
              onClick={() => void cancelCompose()}
            >
              <Square size={14} /> 取消合成
            </Button>
          ) : (
            <Button
              variant="primary"
              className="w-full"
              disabled={busy || !isTauri() || episodeIndex == null || planBlocked}
              title={
                blockReason ?? `合成第${episodeIndex ?? "N"}集 MP4（${activeCount} 段，约 ${Math.round(total)} 秒）`
              }
              onClick={() => void runCompose()}
            >
              <Clapperboard size={14} /> {`合成第${episodeIndex ?? "N"}集`}
            </Button>
          )}
          <p className="text-micro leading-relaxed text-ink-400">
            {isTauri() ? "按镜头顺序拼接：已生视频的镜头用视频片段，其余用静帧按时长补，统一 1080×1920 / 30fps H.264 后输出到应用数据目录 exports。" : "浏览器预览模式无法调用 ffmpeg，请在桌面版合成。"}
          </p>
        </div>
        <div className="flex flex-wrap gap-1">
          <Badge tone="neutral">单段 ≤12s</Badge>
          <Badge tone="neutral">{opts.transition === "cut" ? "硬切" : "淡入淡出"}</Badge>
          {readyCount >= activeCount ? (
            <Badge tone="ok">全部为视频片段</Badge>
          ) : imagedCount + readyCount >= activeCount ? (
            <Badge tone="neutral">{activeCount - readyCount} 段由静帧补入</Badge>
          ) : (
            <Badge tone="warn">缺 {activeCount - readyCount - imagedCount} 段素材</Badge>
          )}
        </div>
      </Card>

      {/* 音频来源：独立一块，不塞进 9:16 预览框（之前误嵌在预览 Card 内，被居中约束挤成怪比例） */}
      {result?.audio_stats ? (
        <Card className="space-y-1.5 p-2.5">
          <div className="flex flex-wrap items-center gap-2 text-micro">
            <span className="font-medium text-ink-300">音频来源</span>
            <Badge tone="accent">视频原音 {result.audio_stats.video_native} 镜</Badge>
            <Badge tone="ok">配音 {result.audio_stats.tts} 镜</Badge>
            <Badge tone="neutral">静音 {result.audio_stats.none} 镜</Badge>
            {result.bgm_asset_name ? <span className="text-ink-500">BGM：{result.bgm_asset_name}</span> : null}
          </div>
          <div className="flex flex-wrap gap-1">
            {(result.audio_sources ?? []).map((a) => (
              <span
                key={a.idx}
                title={
                  a.source === "video_native" ? "第" + a.idx + "镜：视频原音" : a.source === "tts" ? "第" + a.idx + "镜：配音" : "第" + a.idx + "镜：静音"
                }
                className={
                  a.source === "video_native"
                    ? "rounded bg-indigo-950/30 px-1.5 py-0.5 text-micro text-indigo-300"
                    : a.source === "tts"
                      ? "rounded bg-emerald-950/30 px-1.5 py-0.5 text-micro text-emerald-300"
                      : "rounded bg-ink-950/40 px-1.5 py-0.5 text-micro text-ink-500"
                }
              >
                {String(a.idx).padStart(2, "0")}
                {a.source === "video_native" ? "原音" : a.source === "tts" ? "配音" : "静音"}
              </span>
            ))}
          </div>
        </Card>
      ) : null}
      <ProcessExportCard />
    </div>
  );
}