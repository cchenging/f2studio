/** 拍摄技巧（2026-12-28 紧凑网格重排）：景别 / 机位 / 运镜 / 时长 一行四格，
 *  每格 = 小标签 + 当前值 + 示意小图；点值弹出选项面板，悬停选项浮现对应示意图（选「近景」看走近景什么样）。 */
import { useEffect, useRef, useState } from "react";
import type { Shot } from "../../../../lib/api";
import { CAMERAS, CAMERA_POSITIONS, SIZES } from "../../../../lib/shots";
import { cn } from "../../../../lib/utils";
import { DURATIONS } from "../shared";
import { CameraMoveGlyph, CameraPosGlyph, SizeGlyph } from "./ShotSizeGlyph";

type GlyphKind = "size" | "pos" | "move";

function glyphOf(kind: GlyphKind, v: string) {
  if (kind === "size") return <SizeGlyph size={v} />;
  if (kind === "pos") return <CameraPosGlyph pos={v} />;
  return <CameraMoveGlyph move={v} />;
}

function Picker({
  label,
  value,
  options,
  kind,
  withSeconds,
  onPick,
}: {
  label: string;
  value: string;
  options: string[];
  kind: GlyphKind | "time";
  withSeconds?: boolean;
  onPick: (v: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [hover, setHover] = useState<string | null>(null);
  const boxRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [open]);
  const preview = hover ?? value;
  return (
    <div ref={boxRef} className="relative min-w-0">
      <button
        type="button"
        className="f2-focus flex w-full items-center gap-1.5 rounded-md border border-ink-800 bg-ink-950/60 px-1.5 py-1 text-left hover:border-ink-600"
        onClick={() => setOpen((o) => !o)}
        title={label}
      >
        <span className="h-7 w-7 shrink-0 rounded bg-ink-900 p-0.5">
          {kind === "time" ? <span className="flex h-full w-full items-center justify-center text-micro text-ink-300">{value}s</span> : glyphOf(kind, preview)}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-micro text-ink-500">{label}</span>
          <span className="block truncate text-note text-ink-100">{value || "—"}</span>
        </span>
        <span className="shrink-0 text-micro text-ink-600">▾</span>
      </button>
      {open ? (
        <div className="absolute left-0 top-full z-30 mt-1 w-56 rounded-md border border-ink-700 bg-ink-900 p-1.5 shadow-xl">
          {kind !== "time" ? (
            <div className="mx-auto mb-1 h-16 w-16 rounded bg-ink-950 p-1" title="选项示意">
              {glyphOf(kind, preview)}
            </div>
          ) : null}
          <div className="grid grid-cols-2 gap-1">
            {options.map((v) => (
              <button
                key={v}
                type="button"
                className={cn(
                  "f2-focus rounded px-1.5 py-1 text-note",
                  v === value ? "bg-ember-500/15 text-ember-200" : "text-ink-200 hover:bg-ink-800",
                )}
                onMouseEnter={() => setHover(v)}
                onMouseLeave={() => setHover(null)}
                onClick={() => {
                  onPick(v);
                  setOpen(false);
                  setHover(null);
                }}
              >
                {v}
                {withSeconds ? "s" : ""}
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function TechRow({ shot, onPatch }: { shot: Shot; onPatch: (patch: Partial<Shot>) => void }) {
  return (
    <div className="grid grid-cols-4 gap-1.5">
      <Picker
        label="景别"
        value={String(shot.shot_size ?? "")}
        options={SIZES}
        kind="size"
        onPick={(v) => onPatch({ shot_size: v })}
      />
      <Picker
        label="机位"
        value={String(shot.camera_position ?? "")}
        options={CAMERA_POSITIONS}
        kind="pos"
        onPick={(v) => onPatch({ camera_position: v })}
      />
      <Picker
        label="运镜"
        value={String(shot.camera ?? "")}
        options={CAMERAS}
        kind="move"
        onPick={(v) => onPatch({ camera: v })}
      />
      <Picker
        label="时长"
        value={String(Number(shot.duration_sec ?? 0))}
        options={DURATIONS.map(String)}
        kind="time"
        withSeconds
        onPick={(v) => onPatch({ duration_sec: Number(v) })}
      />
    </div>
  );
}
