/**
 * 逐镜时间轴（高级）：转场 / 叠化秒 / 字幕 / 音效按镜覆盖，覆盖整集默认。
 * 渲染区：props 进 props 出，不直接调用 api（字段保存走传入的 updateShotField / commitDraft）。
 */
import { FolderOpen, Play, RotateCcw } from "lucide-react";
import type { Dispatch, SetStateAction } from "react";
import type { EpisodeProductionPlan, Shot } from "../../../lib/api";
import { assetUrl } from "../../../lib/api";
import { pickAnyFile } from "../../../lib/pickFile";
import { Badge, Button, Card, Input, Select, toast } from "../../../components/ui";
import { ReasonChip } from "../../../components/health/UnavailableReason";
import { buildShotHealthItems } from "../../../lib/health/report";
import { healthWordText } from "../../../lib/health/tokens";
import { cn, fmtDuration } from "../../../lib/utils";
import { baseName, shotDuration, SUBTITLE_OPTS, TRANSITION_OPTS } from "../shared";

export interface ComposeShotsTableProps {
  shots: Shot[];
  skip: Record<string, boolean>;
  setSkip: Dispatch<SetStateAction<Record<string, boolean>>>;
  drafts: Record<string, string>;
  setDrafts: Dispatch<SetStateAction<Record<string, string>>>;
  updateShotField: (id: string, field: keyof Shot, value: string | number | null) => Promise<void>;
  commitDraft: (id: string, field: "transition_sec" | "sfx_volume" | "sfx_path") => void;
  resetTimeline: () => void;
  customTransitionCount: number;
  hideSubtitleCount: number;
  sfxShotCount: number;
  focusShotId: string;
  previewRef: { current: HTMLAudioElement | null };
  total: number;
  readyCount: number;
  imagedCount: number;
  active: Shot[];
  voiced: Shot[];
  production: { total: number } | null;
  plan: EpisodeProductionPlan | null;
}

export function ComposeShotsTable({
  shots,
  skip,
  setSkip,
  drafts,
  setDrafts,
  updateShotField,
  commitDraft,
  resetTimeline,
  customTransitionCount,
  hideSubtitleCount,
  sfxShotCount,
  focusShotId,
  previewRef,
  total,
  readyCount,
  imagedCount,
  active,
  voiced,
  production,
  plan,
}: ComposeShotsTableProps) {
  return (
    <Card className="p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <span className="text-micro font-medium text-ink-300">逐镜设置（高级）</span>
          <Badge tone={customTransitionCount || hideSubtitleCount || sfxShotCount ? "accent" : "neutral"}>
            {customTransitionCount || hideSubtitleCount || sfxShotCount ? "有逐镜覆盖" : "跟随全集"}
          </Badge>
        </div>
        <Button size="sm" variant="ghost" title="把所有镜头的转场 / 字幕改回跟随全集默认（音效不受影响）" onClick={resetTimeline}>
          <RotateCcw size={12} /> 全部重置
        </Button>
      </div>
      <p className="mb-2 text-micro leading-4 text-ink-500">
        转场 / 字幕的整集默认值在右侧「合成参数」，此表按镜覆盖：留空即跟随整集默认，逐镜设置只影响本镜。
        「画面」列的「包含 / 排除」按钮决定本镜是否进合成（排除的镜头整行置灰）。{customTransitionCount > 0 ? ` ${customTransitionCount} 镜自定义转场。` : ""}
        {hideSubtitleCount > 0 ? ` ${hideSubtitleCount} 镜不上字幕。` : ""}
        {sfxShotCount > 0 ? ` ${sfxShotCount} 镜有音效。` : ""}
      </p>
      <div className="max-h-[320px] overflow-y-auto rounded bg-ink-850">
        <table className="w-full table-fixed text-micro">
          <thead className="sticky top-0 bg-ink-850 text-ink-400">
            <tr>
              <th className="w-[8%] px-1.5 py-1 text-left font-medium">镜</th>
              <th className="w-[46%] px-1 py-1 text-left font-medium" title="镜头描述 +「包含 / 排除」两态按钮">
                画面
              </th>
              <th className="w-[10%] px-1 py-1 text-left font-medium">转场</th>
              <th className="w-[8%] px-1 py-1 text-left font-medium" title="留空=自动：相邻两镜较短时长的 40%，上限 0.5s">
                叠化秒
              </th>
              <th className="w-[9%] px-1 py-1 text-left font-medium">字幕</th>
              <th className="w-[19%] px-1 py-1 text-left font-medium">音效（路径 / 试听）</th>
            </tr>
          </thead>
          <tbody>
            {shots.map((s) => {
              const dKey = (field: string) => `${s.id}:${field}`;
              const sfx = String(s.sfx_path ?? "");
              const off = !!skip[s.id];
              return (
                <tr
                  key={s.id}
                  id={`shotrow-${s.id}`}
                  className={cn(
                    off ? "opacity-40" : "hover:bg-ink-850/50",
                    focusShotId === String(s.id) && "bg-ember-500/10",
                  )}
                >
                  <td className="px-1.5 py-1 align-top">
                    <div className="font-mono text-ink-400">{String(Number(s.index_no)).padStart(2, "0")}</div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1">
                      {s.audio_path ? (
                        <span className="shrink-0 rounded bg-emerald-950 px-1 text-micro text-emerald-400">配音</span>
                      ) : null}
                      {Number(s.image_draft ?? 0) === 1 ? (
                        <ReasonChip
                          code="draft_image"
                          items={buildShotHealthItems(s, plan?.script_hash ?? "")}
                          label={healthWordText("draft_image")}
                          tone="warn"
                          className="shrink-0"
                        />
                      ) : null}
                    </div>
                  </td>
                  <td className="px-1 py-1 align-top">
                    <div className="flex items-center gap-1.5">
                      {/* T2-6：勾选框换成「包含 / 排除」两态按钮，点一下就能看出这一镜是否进合成 */}
                      <button
                        type="button"
                        aria-pressed={!off}
                        title={off ? "已排除：这一镜不参与合成，点一下改回包含" : "已包含：这一镜会进合成，点一下排除"}
                        onClick={() => setSkip((m) => ({ ...m, [s.id]: !off }))}
                        className={cn(
                          "shrink-0 rounded px-1.5 py-0.5 text-micro leading-4 transition-colors",
                          off
                            ? "bg-ink-950/40 text-ink-500 hover:text-ink-300"
                            : "bg-ember-500/10 text-ember-300 hover:bg-ember-500/20",
                        )}
                      >
                        {off ? "排除" : "包含"}
                      </button>
                      <span
                        className="min-w-0 flex-1 truncate text-ink-300"
                        title={String(s.description ?? "未命名")}
                      >
                        {String(s.description ?? "未命名")}
                      </span>
                      <span className="shrink-0 text-micro text-ink-400">{shotDuration(s).toFixed(1)}s</span>
                    </div>
                  </td>
                  <td className="px-1 py-1 align-top">
                    <Select
                      className="h-7 w-full text-micro"
                      value={String(s.transition ?? "")}
                      title="本镜入点转场：跟随全集 / 硬切 / 叠化"
                      onChange={(e) => void updateShotField(s.id, "transition", e.target.value)}
                    >
                      {TRANSITION_OPTS.map((o) => (
                        <option key={o.value} value={o.value}>{o.label}</option>
                      ))}
                    </Select>
                  </td>
                  <td className="px-1 py-1 align-top">
                    <Input
                      className="h-7 w-full px-1 text-micro"
                      type="number"
                      min={0}
                      max={2}
                      step={0.05}
                      placeholder="自动"
                      title="留空=自动；填写后覆盖本镜入点叠化秒数"
                      value={drafts[dKey("transition_sec")] ?? (s.transition_sec == null ? "" : String(s.transition_sec))}
                      onChange={(e) => setDrafts((d) => ({ ...d, [dKey("transition_sec")]: e.target.value }))}
                      onBlur={() => commitDraft(s.id, "transition_sec")}
                    />
                  </td>
                  <td className="px-1 py-1 align-top">
                    <Select
                      className="h-7 w-full text-micro"
                      value={String(s.subtitle_mode ?? "")}
                      title="本镜字幕：默认出字幕 / 本镜不出字幕"
                      onChange={(e) => void updateShotField(s.id, "subtitle_mode", e.target.value)}
                    >
                      {SUBTITLE_OPTS.map((o) => (
                        <option key={o.value} value={o.value}>{o.label}</option>
                      ))}
                    </Select>
                  </td>
                  <td className="px-1 py-1 align-top">
                    <div className="flex items-center gap-1">
                      <Input
                        className="h-7 min-w-[60px] flex-1 px-1 font-mono text-micro"
                        placeholder="无音效"
                        title={sfx ? `${baseName(sfx)}（${sfx}）` : "本镜音效文件路径（合成时作为一路音效床混入）"}
                        value={drafts[dKey("sfx_path")] ?? sfx}
                        onChange={(e) => setDrafts((d) => ({ ...d, [dKey("sfx_path")]: e.target.value }))}
                        onBlur={() => commitDraft(s.id, "sfx_path")}
                      />
                      {sfx ? (
                        <button
                          type="button"
                          className="shrink-0 rounded p-0.5 text-ink-400 hover:bg-ink-800 hover:text-ink-200"
                          title="试听这一镜的音效"
                          onClick={() => {
                            const url = assetUrl(sfx);
                            if (!url) {
                              toast({ tone: "warn", text: "浏览器预览模式无法试听本地音效" });
                              return;
                            }
                            previewRef.current?.pause();
                            const a = new Audio(url);
                            previewRef.current = a;
                            void a.play().catch(() => toast({ tone: "warn", text: "音效试听失败" }));
                          }}
                        >
                          <Play size={12} />
                        </button>
                      ) : null}
                      <button
                        type="button"
                        className="shrink-0 rounded p-0.5 text-ink-400 hover:bg-ink-800 hover:text-ink-200"
                        title="从文件选择框挑一个音效"
                        onClick={() =>
                          void (async () => {
                            const f = await pickAnyFile("选择本镜音效");
                            if (f) {
                              setDrafts((d) => {
                                const next = { ...d };
                                delete next[dKey("sfx_path")];
                                return next;
                              });
                              await updateShotField(s.id, "sfx_path", f);
                            }
                          })()
                        }
                      >
                        <FolderOpen size={12} />
                      </button>
                      {sfx ? (
                        <button
                          type="button"
                          className="shrink-0 rounded p-0.5 text-ink-400 hover:bg-ink-800 hover:text-ink-200"
                          title="清除本镜音效"
                          onClick={() => void updateShotField(s.id, "sfx_path", null)}
                        >
                          ×
                        </button>
                      ) : null}
                      <Input
                        className="h-7 w-[42px] px-1 text-micro"
                        type="number"
                        min={0.1}
                        max={3}
                        step={0.1}
                        title="音效增益倍数（默认 1.0）"
                        value={drafts[dKey("sfx_volume")] ?? (s.sfx_volume == null ? "1" : String(s.sfx_volume))}
                        onChange={(e) => setDrafts((d) => ({ ...d, [dKey("sfx_volume")]: e.target.value }))}
                        onBlur={() => commitDraft(s.id, "sfx_volume")}
                      />
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {/* 计数行：原「镜头序列」卡底部的合计信息，跟着时间轴一起看 */}
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-micro text-ink-500">
        <span>合计 {fmtDuration(total)}</span>
        <span>已出视频 {readyCount}</span>
        <span>有静帧 {imagedCount}</span>
        <span>
          已配音 {voiced.length}/{active.length}
        </span>
        <span>纳入合成 {active.length}/{shots.length} 镜</span>
        {production && production.total > 0 && plan && plan.stats.image_draft > 0 ? (
          <ReasonChip
            code="draft_image"
            items={shots.flatMap((x) => buildShotHealthItems(x, plan.script_hash)).filter((it) => it.code === "draft_image")}
            label={`${healthWordText("draft_image")} ${plan.stats.image_draft}（不进合成）`}
            tone="warn"
          />
        ) : null}
      </div>
    </Card>
  );
}