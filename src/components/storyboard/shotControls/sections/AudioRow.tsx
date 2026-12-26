/** 声音：音频路由 + 音效胶囊（单值）+ 音量 + 音效选择面板 */
import { Plus, Volume2, X } from "lucide-react";
import type { Shot } from "../../../../lib/api";
import { cn } from "../../../../lib/utils";
import { Select } from "../../../ui";
import { Row } from "../Row";
import { AUDIO_ROUTES, SEL, baseName } from "../shared";
import { useSfxList } from "../useSfxList";

export function AudioRow({ shot, onPatch }: { shot: Shot; onPatch: (patch: Partial<Shot>) => void }) {
  // 音效：后端 media.rs 只认单个 sfx_path（is_file 判定），这里保持单值语义
  const sfxPath = String(shot.sfx_path ?? "").trim();
  const { sfxOpen, setSfxOpen, sfxList, sfxBusy, openSfx } = useSfxList();
  return (
    <>
        <Row label="声音">
          <Select
            className={SEL}
            value={String(shot.audio_route ?? "")}
            onChange={(e) => onPatch({ audio_route: e.target.value })}
            title="音频路由：这一镜的声音怎么出"
          >
            <option value="">音频路由 —</option>
            {AUDIO_ROUTES.map((r) => (
              <option key={r.v} value={r.v}>
                {r.label}
              </option>
            ))}
          </Select>

          {/* 音效胶囊（单值） */}
          {sfxPath ? (
            <span className="inline-flex items-center gap-1 rounded bg-ink-950/60 px-1.5 py-0.5 text-note text-ink-300">
              <Volume2 size={10} className="shrink-0 text-ink-500" />
              <span className="max-w-[120px] truncate" title={sfxPath}>
                {baseName(sfxPath)}
              </span>
              <button
                type="button"
                className="f2-focus text-ink-600 hover:text-red-300"
                title="移除该音效"
                onClick={() => onPatch({ sfx_path: "" })}
              >
                <X size={10} />
              </button>
            </span>
          ) : null}
          <button
            type="button"
            className="f2-focus inline-flex items-center gap-0.5 rounded border border-dashed border-ink-700 px-1.5 py-0.5 text-note text-ink-400 hover:text-ink-200"
            onClick={openSfx}
            title={sfxPath ? "本镜只能挂一个音效，选新的会替换" : "从素材库选一个音效"}
          >
            <Plus size={10} /> 加音效
          </button>

          {/* 音量 */}
          <span className="inline-flex items-center gap-1 text-note text-ink-500" title="音效音量">
            音量
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              className="h-1 w-16 accent-ember-500"
              value={Math.round((shot.sfx_volume == null ? 1 : Number(shot.sfx_volume)) * 100)}
              onChange={(e) => onPatch({ sfx_volume: Number(e.target.value) / 100 })}
            />
            <span className="tabular-nums text-ink-400">
              {Math.round((shot.sfx_volume == null ? 1 : Number(shot.sfx_volume)) * 100)}
            </span>
          </span>
        </Row>

        {/* 音效选择面板 */}
        {sfxOpen ? (
          <div className="rounded-md border border-ink-800 bg-ink-950/60 p-1.5">
            {sfxBusy ? (
              <div className="px-1 py-1 text-note text-ink-500">读取素材库…</div>
            ) : sfxList.length === 0 ? (
              <div className="px-1 py-1 text-note text-ink-500">素材库里还没有音效，先去素材库上传</div>
            ) : (
              <div className="flex max-h-32 flex-wrap gap-1 overflow-auto">
                {sfxList.map((m) => {
                  const p = String(m.path ?? "");
                  if (!p) return null;
                  return (
                    <button
                      key={String(m.id)}
                      type="button"
                      className={cn(
                        "f2-focus max-w-[140px] truncate rounded border px-1.5 py-0.5 text-note",
                        p === sfxPath
                          ? "border-ember-500/50 bg-ember-500/20 text-ember-100"
                          : "border-ink-800 bg-ink-900 text-ink-300 hover:text-ink-100",
                      )}
                      title={p}
                      onClick={() => {
                        onPatch({ sfx_path: p });
                        setSfxOpen(false);
                      }}
                    >
                      {String(m.name ?? baseName(p))}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        ) : null}
    </>
  );
}
