/** 画面描述 + @资产：角色 chip 可移除，描述输入不写库，失焦才落库 */
import { useEffect, useState } from "react";
import { Box, UserPlus, X } from "lucide-react";
import type { Character, Shot } from "../../../../lib/api";

export function DescBlock({
  shot,
  charIds,
  characters,
  propOptions,
  onPatch,
  onOpenAssets,
}: {
  shot: Shot;
  charIds: string[];
  characters: Character[];
  /** 项目里的道具（手动补绑用） */
  propOptions?: { id: string; name: string }[];
  onPatch: (patch: Partial<Shot>) => void;
  onOpenAssets?: () => void;
}) {
  const propIds = (() => {
    const raw = String(shot.prop_ids ?? "").trim();
    if (!raw) return [] as string[];
    try {
      const v = JSON.parse(raw);
      return Array.isArray(v) ? v.map((x) => String(x ?? "")).filter(Boolean) : [];
    } catch {
      return [] as string[];
    }
  })();
  const propName = (id: string) => propOptions?.find((p) => p.id === id)?.name ?? id;
  // 描述本地态：输入不写库，失焦/停止输入后落库
  const [desc, setDesc] = useState(String(shot.description ?? ""));
  useEffect(() => setDesc(String(shot.description ?? "")), [shot.id, shot.description]);
  // 2026-12-28 平铺重排：动作 / 情绪 / 光位 / 本镜陈设随卡直读直改（拆镜已写全，缺的留空人工补）
  const [action, setAction] = useState(String(shot.action ?? ""));
  const [emotion, setEmotion] = useState(String(shot.emotion ?? ""));
  const [lighting, setLighting] = useState(String(shot.lighting ?? ""));
  const [sceneNote, setSceneNote] = useState(String(shot.scene_note ?? ""));
  useEffect(() => {
    setAction(String(shot.action ?? ""));
    setEmotion(String(shot.emotion ?? ""));
    setLighting(String(shot.lighting ?? ""));
    setSceneNote(String(shot.scene_note ?? ""));
  }, [shot.id, shot.action, shot.emotion, shot.lighting, shot.scene_note]);
  return (
        <div className="flex flex-col gap-1.5">
          {/* 道具：自动识别已绑定的在这里可见可删，也可手动补绑（生视频时这些道具图会进参考） */}
          <div className="flex items-center gap-2">
            <span className="w-14 shrink-0 text-note text-ink-500">道具</span>
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
              {propIds.map((pid) => (
                <span
                  key={pid}
                  className="inline-flex items-center gap-0.5 rounded bg-ember-500/12 px-1.5 py-0.5 text-note text-ember-200"
                  title="生视频时该道具图会作为参考送入模型"
                >
                  <Box size={9} /> {propName(pid)}
                  <button
                    type="button"
                    className="f2-focus text-ember-200/60 hover:text-red-300"
                    title="移除该道具"
                    onClick={() => onPatch({ prop_ids: JSON.stringify(propIds.filter((x) => x !== pid)) })}
                  >
                    <X size={10} />
                  </button>
                </span>
              ))}
              <select
                className="rounded bg-ink-800 px-1.5 py-0.5 text-note text-ink-300"
                value=""
                onChange={(e) => {
                  const id = e.target.value;
                  if (!id) return;
                  const next = propIds.includes(id) ? propIds : [...propIds, id];
                  onPatch({ prop_ids: JSON.stringify(next) });
                }}
                title="手动补绑本镜出现的道具"
              >
                <option value="">＋ 补道具</option>
                {(propOptions ?? [])
                  .filter((p) => !propIds.includes(p.id))
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name || p.id}
                    </option>
                  ))}
              </select>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-14 shrink-0 text-note text-ink-500">画面描述</span>
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
              {charIds.map((cid) => {
                const name = characters.find((c) => String(c.id) === String(cid))?.name ?? cid;
                return (
                  <span
                    key={cid}
                    className="inline-flex items-center gap-0.5 rounded bg-ember-500/12 px-1.5 py-0.5 text-note text-ember-200"
                    title="出图 / 生视频时强制引用该角色参考图"
                  >
                    @{name}
                    <button
                      type="button"
                      className="f2-focus text-ember-200/60 hover:text-red-300"
                      title="移除该角色"
                      onClick={() => {
                        const next = charIds.filter((x) => x !== cid);
                        onPatch({ character_ids: JSON.stringify(next) });
                      }}
                    >
                      <X size={10} />
                    </button>
                  </span>
                );
              })}
              <button
                type="button"
                className="f2-focus inline-flex items-center gap-0.5 rounded border border-dashed border-ink-700 px-1.5 py-0.5 text-note text-ink-400 hover:text-ink-200"
                onClick={() => onOpenAssets?.()}
              >
                <UserPlus size={10} /> @资产
              </button>
            </div>
          </div>
          <textarea
            className="f2-focus min-h-[64px] w-full resize-y rounded-md border border-ink-800 bg-ink-950/60 px-2 py-1.5 text-note leading-5 text-ink-100"
            rows={3}
            value={desc}
            placeholder="这一镜画面里发生什么（人物、动作、环境、光线）"
            onChange={(e) => setDesc(e.target.value)}
            onBlur={() => {
              if (desc !== String(shot.description ?? "")) onPatch({ description: desc });
            }}
          />
          <div className="grid grid-cols-2 gap-1.5">
            <label className="flex items-center gap-1.5">
              <span className="w-14 shrink-0 text-note text-ink-500">动作</span>
              <input
                className="f2-focus min-w-0 flex-1 rounded-md border border-ink-800 bg-ink-950/60 px-2 py-1 text-note text-ink-100"
                value={action}
                placeholder="起手姿态 → 终态，≤40 字"
                onChange={(e) => setAction(e.target.value)}
                onBlur={() => {
                  if (action !== String(shot.action ?? "")) onPatch({ action });
                }}
              />
            </label>
            <label className="flex items-center gap-1.5">
              <span className="w-14 shrink-0 text-note text-ink-500">情绪</span>
              <input
                className="f2-focus min-w-0 flex-1 rounded-md border border-ink-800 bg-ink-950/60 px-2 py-1 text-note text-ink-100"
                value={emotion}
                placeholder="起始 → 结束，≤20 字"
                onChange={(e) => setEmotion(e.target.value)}
                onBlur={() => {
                  if (emotion !== String(shot.emotion ?? "")) onPatch({ emotion });
                }}
              />
            </label>
            <label className="flex items-center gap-1.5">
              <span className="w-14 shrink-0 text-note text-ink-500">光位</span>
              <input
                className="f2-focus min-w-0 flex-1 rounded-md border border-ink-800 bg-ink-950/60 px-2 py-1 text-note text-ink-100"
                value={lighting}
                placeholder="主光方向、色温或明暗反差，≤30 字"
                onChange={(e) => setLighting(e.target.value)}
                onBlur={() => {
                  if (lighting !== String(shot.lighting ?? "")) onPatch({ lighting });
                }}
              />
            </label>
            <label className="flex items-center gap-1.5">
              <span className="w-14 shrink-0 text-note text-ink-500">陈设</span>
              <input
                className="f2-focus min-w-0 flex-1 rounded-md border border-ink-800 bg-ink-950/60 px-2 py-1 text-note text-ink-100"
                value={sceneNote}
                placeholder="本镜特有的道具/环境细节，≤40 字"
                onChange={(e) => setSceneNote(e.target.value)}
                onBlur={() => {
                  if (sceneNote !== String(shot.scene_note ?? "")) onPatch({ scene_note: sceneNote });
                }}
              />
            </label>
          </div>
        </div>
  );
}
