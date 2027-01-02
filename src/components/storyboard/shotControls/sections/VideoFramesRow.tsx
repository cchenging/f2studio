/**
 * G-19 本地首/尾帧行：显示这次视频生成真正会送进模型的首/尾帧（与后端取材同源），
 * 并通过选择器从本地素材里挑：本镜当前画面 / 下一镜画面 / 本镜候选图 / 资产参考图 /
 * 已导入的本地帧 / 从电脑选图（自动复制进工程 assets/frames/）。
 */
import { useEffect, useState } from "react";
import { ImagePlus, RotateCcw } from "lucide-react";
import type { Shot, VideoFrameOption, VideoFramePick, VideoFramePlan } from "../../../../lib/api";
import { api, assetUrl } from "../../../../lib/api";
import { useSelectionTick } from "../../../../lib/modelSelector";
import { pickImageFile } from "../../../../lib/pickFile";
import { framePlanHint, frameTileTitle, groupFrameOptions } from "../../../../lib/videoFrames";
import { Button, Modal, toast } from "../../../ui";
import { cn } from "../../../../lib/utils";

function FrameTile({
  which,
  pick,
  onPick,
  onClear,
}: {
  which: "first" | "last";
  pick: VideoFramePick | null;
  onPick: () => void;
  onClear: () => void;
}) {
  const explicit = pick?.source === "explicit";
  return (
    <div
      className="flex min-w-0 items-center gap-1.5 rounded border border-ink-700 bg-ink-950/40 p-1"
      data-video-frame={which}
      data-video-frame-path={pick?.path ?? ""}
      data-video-frame-source={pick?.source ?? ""}
    >
      {pick ? (
        <img
          src={assetUrl(pick.path)}
          alt=""
          className="h-9 w-9 shrink-0 rounded object-cover"
          loading="lazy"
          data-video-frame-thumb={which}
        />
      ) : (
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded bg-ink-850 text-micro text-ink-500">无</span>
      )}
      <div className="min-w-0 max-w-[132px]">
        <div className="truncate text-note text-ink-200" title={frameTileTitle(which, pick)} data-video-frame-label={which}>
          {frameTileTitle(which, pick)}
        </div>
        <div className="truncate text-micro text-ink-500" title={pick?.path ?? ""}>
          {pick?.name ?? "—"}
        </div>
      </div>
      <Button
        variant="outline"
        className="h-6 shrink-0 px-1.5 text-note"
        data-video-frame-pick={which}
        onClick={onPick}
        title={which === "first" ? "选一张本地素材作首帧" : "选一张本地素材作尾帧"}
      >
        选
      </Button>
      {explicit ? (
        <button
          type="button"
          className="f2-focus shrink-0 rounded p-0.5 text-ink-500 hover:text-ink-200"
          data-video-frame-clear={which}
          title={which === "first" ? "恢复自动：首帧用本镜当前画面" : "恢复自动：尾帧用下一镜当前画面"}
          onClick={onClear}
        >
          <RotateCcw size={11} />
        </button>
      ) : null}
    </div>
  );
}

export function VideoFramesRow({
  shot,
  onPatch,
}: {
  shot: Shot;
  onPatch: (patch: Partial<Shot>) => void;
}) {
  const [plan, setPlan] = useState<VideoFramePlan | null>(null);
  const tick = useSelectionTick();
  const [failed, setFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [picking, setPicking] = useState<"first" | "last" | null>(null);
  const [options, setOptions] = useState<VideoFrameOption[]>([]);
  const [optLoading, setOptLoading] = useState(false);
  const [optErr, setOptErr] = useState("");
  const [importing, setImporting] = useState(false);

  useEffect(() => {
    let alive = true;
    setFailed(false);
    void api
      .shotVideoRefs(String(shot.id))
      .then((r) => {
        if (!alive) return;
        setPlan((r.frames as VideoFramePlan | null) ?? null);
      })
      .catch(() => {
        if (alive) {
          setFailed(true);
          setPlan(null);
        }
      });
    return () => {
      alive = false;
    };
  }, [shot.id, shot.image_path, shot.video_drive, shot.reference_video, shot.video_first_frame, shot.video_last_frame, reloadKey, tick]);

  const openPicker = async (which: "first" | "last") => {
    setPicking(which);
    setOptions([]);
    setOptErr("");
    setOptLoading(true);
    try {
      const r = await api.shotVideoFrameOptions(String(shot.id));
      setOptions(r.options ?? []);
    } catch (e) {
      setOptErr(e instanceof Error ? e.message : String(e));
    } finally {
      setOptLoading(false);
    }
  };

  const choose = (o: VideoFrameOption) => {
    if (!picking) return;
    const field = picking === "first" ? "video_first_frame" : "video_last_frame";
    onPatch({ [field]: o.path } as Partial<Shot>);
    setPicking(null);
    setReloadKey((k) => k + 1);
  };

  const clear = (which: "first" | "last") => {
    const field = which === "first" ? "video_first_frame" : "video_last_frame";
    onPatch({ [field]: "" } as Partial<Shot>);
    setReloadKey((k) => k + 1);
  };

  const importLocal = async () => {
    if (!picking || importing) return;
    const path = await pickImageFile(picking === "first" ? "选择本地图片作首帧" : "选择本地图片作尾帧");
    if (!path) return;
    setImporting(true);
    try {
      const r = await api.shotVideoFrameImport(path);
      const field = picking === "first" ? "video_first_frame" : "video_last_frame";
      onPatch({ [field]: r.path } as Partial<Shot>);
      toast({
        tone: "ok",
        text: r.imported
          ? `本地图片已复制进工程素材并设为${picking === "first" ? "首帧" : "尾帧"}：${r.name}`
          : `已设为${picking === "first" ? "首帧" : "尾帧"}（图片已在工程素材内）：${r.name}`,
      });
      setPicking(null);
      setReloadKey((k) => k + 1);
    } catch (e) {
      toast({ tone: "err", text: e instanceof Error ? e.message : String(e), ttl: 9000 });
    } finally {
      setImporting(false);
    }
  };

  // 浏览器预览/无通道时后端没有对应数据：不占位刷错
  if (failed) return <span className="text-micro text-ink-500">本地首/尾帧：桌面版读取</span>;
  if (!plan) return <span className="text-micro text-ink-500">正在核对首/尾帧…</span>;

  const drive = plan.drive;
  const lastEnabled = drive === "first_last";
  const groups = groupFrameOptions(options);
  const hint = framePlanHint(plan);

  return (
    <>
      <div className="flex flex-col gap-1.5" data-video-frames data-video-frames-drive={drive}>
        <div className="flex flex-wrap items-center gap-1.5">
          <FrameTile which="first" pick={plan.first} onPick={() => void openPicker("first")} onClear={() => clear("first")} />
          {lastEnabled ? (
            <FrameTile which="last" pick={plan.last} onPick={() => void openPicker("last")} onClear={() => clear("last")} />
          ) : (
            <span className="text-micro text-ink-500" data-video-frame-last-off>
              尾帧仅「首尾帧」驱动时启用
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <span
            className={cn(
              "text-micro",
              lastEnabled && !plan.last ? "text-amber-400" : "text-ink-500",
            )}
            data-video-frame-hint
          >
            {hint}
          </span>
          <span className="text-micro text-ink-600" data-video-frame-drive>
            · 驱动：{drive}
          </span>
        </div>
        {plan.notes.length > 0 ? (
          <ul className="flex flex-col gap-0.5" data-video-frame-notes>
            {plan.notes.map((n) => (
              <li key={n} className="text-micro text-amber-400/90">
                {n}
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      <Modal
        open={!!picking}
        title={picking === "first" ? "选首帧 · 本地素材" : "选尾帧 · 本地素材"}
        size="md"
        onClose={() => setPicking(null)}
        footer={
          <>
            <span className="mr-auto text-micro text-ink-500">选中的本机图片会自动复制进工程素材 assets/frames/，不改动源文件</span>
            <Button variant="outline" data-video-frame-import disabled={importing} onClick={() => void importLocal()}>
              <ImagePlus size={13} /> {importing ? "正在导入…" : "从电脑选图…"}
            </Button>
            <Button variant="ghost" onClick={() => setPicking(null)}>
              关闭
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-2" data-video-frame-picker>
          {optLoading ? (
            <div className="py-6 text-center text-micro text-ink-500">正在读取本地素材…</div>
          ) : optErr ? (
            <div className="rounded bg-ink-850 px-2 py-4 text-center text-note text-red-300" data-video-frame-opt-err>
              {optErr}
            </div>
          ) : options.length === 0 ? (
            <div className="rounded bg-ink-850 px-2 py-6 text-center text-micro text-ink-500" data-video-frame-opt-empty>
              这个工程里还没有可用图片：可点「从电脑选图…」导入一张
            </div>
          ) : (
            groups.map((g) => (
              <div key={g.group} className="flex flex-col gap-1" data-video-frame-group={g.group}>
                <div className="text-micro text-ink-500">{g.group}</div>
                <div className="flex flex-wrap gap-1.5">
                  {g.items.map((o) => (
                    <button
                      key={o.path}
                      type="button"
                      className="f2-focus flex w-[152px] items-center gap-1.5 rounded border border-ink-700 bg-ink-950/40 p-1 text-left hover:border-emerald-700"
                      data-video-frame-option
                      data-option-kind={o.kind}
                      data-option-path={o.path}
                      title={o.path}
                      onClick={() => choose(o)}
                    >
                      <img
                        src={assetUrl(o.path)}
                        alt=""
                        className="h-10 w-10 shrink-0 rounded object-cover"
                        loading="lazy"
                      />
                      <span className="min-w-0">
                        <span className="block truncate text-note text-ink-200">{o.label}</span>
                        <span className="block truncate text-micro text-ink-500">{o.kind}</span>
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      </Modal>
    </>
  );
}
