/** 站位与轴线（折叠）：每个关联角色给左/中/右站位，轴线下拉保持或越轴 */
import type { Character, Shot } from "../../../../lib/api";
import { cn } from "../../../../lib/utils";
import { Select } from "../../../ui";
import { SEL, writeCast, type CastEntry } from "../shared";

export function CastAxis({
  cast,
  charIds,
  characters,
  onPatch,
}: {
  cast: CastEntry[];
  charIds: string[];
  characters: Character[];
  onPatch: (patch: Partial<Shot>) => void;
}) {
  const axis = cast.find((e) => e.axis)?.axis ?? "保持";

  const setCastState = (cid: string, state: string) => {
    const next = [...cast];
    const i = next.findIndex((e) => e.id === cid);
    if (i >= 0) next[i] = { ...next[i], state };
    else next.push({ id: cid, state });
    onPatch({ cast_state: writeCast(next) });
  };

  const setAxis = (v: string) => {
    const next = [...cast];
    const i = next.findIndex((e) => e.axis);
    if (i >= 0) next[i] = { ...next[i], axis: v };
    else if (next.length > 0) next[0] = { ...next[0], axis: v };
    else next.push({ id: "_axis", state: "", axis: v });
    onPatch({ cast_state: writeCast(next) });
  };
  return (
        <details className="rounded-md border border-ink-800/60 bg-ink-950/30 px-2 py-1.5">
          <summary className="f2-focus cursor-pointer select-none text-note text-ink-400">站位与轴线</summary>
          <div className="mt-2 flex flex-col gap-1.5">
            {charIds.length === 0 ? (
              <span className="text-note text-ink-500">这一镜还没关联角色：先在上面 @ 一个角色</span>
            ) : (
              charIds.map((cid) => {
                const name = characters.find((c) => String(c.id) === String(cid))?.name ?? cid;
                const cur = cast.find((e) => e.id === cid)?.state ?? "";
                return (
                  <div key={cid} className="flex items-center gap-2">
                    <span className="w-14 shrink-0 truncate text-note text-ink-300">{name}</span>
                    <div className="flex items-center gap-1">
                      {["左", "中", "右"].map((pos) => (
                        <button
                          key={pos}
                          type="button"
                          className={cn(
                            "f2-focus h-6 rounded border px-2 text-note",
                            cur === pos
                              ? "border-ember-500/50 bg-ember-500/20 text-ember-100"
                              : "border-ink-800 bg-ink-950/50 text-ink-400 hover:text-ink-200",
                          )}
                          onClick={() => setCastState(cid, pos)}
                        >
                          {pos}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })
            )}
            <div className="flex items-center gap-2">
              <span className="w-14 shrink-0 text-note text-ink-500">轴线</span>
              <Select className={SEL} value={axis} onChange={(e) => setAxis(e.target.value)} title="轴线方向">
                <option value="保持">180° 轴线 保持</option>
                <option value="越轴">越轴</option>
              </Select>
            </div>
          </div>
        </details>
  );
}
