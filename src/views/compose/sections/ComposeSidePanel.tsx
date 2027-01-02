/**
 * 合成页右段：合成参数（音色 / 语速 / BGM / 转场 / 字幕 / 合成按钮）+ 音频来源。
 * 「音画同步」的聚焦落点即本卡。渲染区：props 进 props 出，不直接调用 api。
 */
import { Clapperboard, Square } from "lucide-react";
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
  const canRun = isTauri() && episodeIndex != null && !planBlocked;
  const spec = EXPORT_SPECS.find((item) => item.key === opts.profile);
  return (
    <div className="space-y-3">
      <div ref={controlAnchor} className="h-0" aria-hidden="true" />
      <Card className={cn("space-y-2.5 p-3", flash === "audio" && "bg-ember-500/12")}>
        <div>
          <div className="text-body font-semibold text-ink-100">生成成片</div>
          <p className="mt-1 text-micro leading-5 text-ink-400">
            不需要先调参数。素材齐了直接点下面按钮，按镜头顺序生成 MP4 并保存到导出目录。
          </p>
        </div>
        <BlockedHint reason={blockReason} truncate />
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
            disabled={busy || !canRun}
            title={blockReason ?? `生成第${episodeIndex ?? "N"}集成片（${activeCount} 段，约 ${Math.round(total)} 秒）`}
            onClick={() => void runCompose()}
          >
            <Clapperboard size={14} /> {`${result ? "重新生成" : "开始生成"}第${episodeIndex ?? "N"}集成片`}
          </Button>
        )}
        <p className="text-micro leading-relaxed text-ink-400">
          {isTauri()
            ? `本次将生成约 ${Math.round(total)} 秒成片${spec ? `（${spec.width}×${spec.height}）` : ""}。没有配音的镜头会按设置静音或使用视频原音。`
            : "浏览器预览模式不能生成 MP4，请在桌面版操作。"}
        </p>
        <div className="flex flex-wrap gap-1">
          {readyCount >= activeCount ? (
            <Badge tone="ok">全部镜头都有视频</Badge>
          ) : imagedCount + readyCount >= activeCount ? (
            <Badge tone="neutral">{activeCount - readyCount} 个镜头会用静态画面</Badge>
          ) : (
            <Badge tone="warn">还缺 {activeCount - readyCount - imagedCount} 个镜头素材</Badge>
          )}
        </div>
        <details className="rounded-md bg-ink-950/35 px-2 py-1.5">
          <summary className="cursor-pointer text-micro text-ink-400">高级设置（规格 / 配音 / 音乐 / 字幕 / 转场）</summary>
          <div className="space-y-2.5 pt-2">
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
            <Field label={`背景音乐音量 ${Math.round(opts.bgmVolume * 100)}%`}>
              <input type="range" min={0} max={1} step={0.05} value={opts.bgmVolume} onChange={(e) => setOpts((o) => ({ ...o, bgmVolume: Number(e.target.value) }))} className="w-full accent-ember-500" />
            </Field>
            <Field label="背景音乐（留空表示不加）">
              <Select
                className="mb-1.5 h-7 w-full text-micro"
                value={bgmAssets.some((a) => String(a.id) === opts.bgmPath) ? opts.bgmPath : ""}
                onChange={(e) => setOpts((o) => ({ ...o, bgmPath: e.target.value }))}
                title={bgmAssets.length === 0 ? "素材库为空，可点下面按钮直接选音频文件" : "选一条素材库里的背景音乐"}
              >
                <option value="">
                  {bgmAssets.length === 0 ? "素材库里暂时没有音乐" : "（不使用素材库）"}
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
                  placeholder="也可以直接选择本地音频文件"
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
            <Field label="镜头之间怎么衔接">
              <Select value={opts.transition} onChange={(e) => setOpts((o) => ({ ...o, transition: e.target.value as ComposeOpts["transition"] }))}>
                <option value="cut">硬切（直接切换）</option>
                <option value="fade">淡入淡出（柔和切换）</option>
              </Select>
            </Field>
            <Field label="字幕样式">
              <Select value={opts.subtitleStyle} onChange={(e) => setOpts((o) => ({ ...o, subtitleStyle: e.target.value as ComposeOpts["subtitleStyle"] }))}>
                <option value="srt">标准字幕</option>
                <option value="ass">特效字幕</option>
              </Select>
            </Field>
            <div className="flex items-center justify-between rounded px-2 py-1.5 bg-ink-850">
              <span className="text-micro text-ink-300">把字幕显示在画面里</span>
              <input type="checkbox" checked={opts.subtitle} onChange={(e) => setOpts((o) => ({ ...o, subtitle: e.target.checked }))} className="accent-ember-500" />
            </div>
            <div className="flex items-center justify-between rounded px-2 py-1.5 bg-ink-850">
              <span className="text-micro text-ink-300">把配音混进成片</span>
              <input type="checkbox" checked={opts.includeVoice} onChange={(e) => setOpts((o) => ({ ...o, includeVoice: e.target.checked }))} className="accent-ember-500" />
            </div>
          </div>
        </details>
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
