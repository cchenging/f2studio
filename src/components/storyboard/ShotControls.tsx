/** ShotControls：卡片右栏控件（卡与抽屉共用）。上半 = 拍摄技巧 / 连戏 / 站位轴线 / 画面描述 / 生视频参考 */
/** 下半 = 台词 / 声音 / 音效面板 / 已有配音；各区已拆到 shotControls/sections，本文件只做装配与 cast 解析 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Character, Shot } from "../../lib/api";
import { CastAxis } from "./shotControls/sections/CastAxis";
import { ChainRow } from "./shotControls/sections/ChainRow";
import { DescBlock } from "./shotControls/sections/DescBlock";
import { DialogueBlock } from "./shotControls/sections/DialogueBlock";
import { AudioRow } from "./shotControls/sections/AudioRow";
import { RefVideoRow } from "./shotControls/sections/RefVideoRow";
import { VideoFramesRow } from "./shotControls/sections/VideoFramesRow";
import { TechRow } from "./shotControls/sections/TechRow";
import { VoiceRow } from "./shotControls/sections/VoiceRow";
import { readCast, readCharIds } from "./shotControls/shared";
import { ShotRefs } from "./ShotRefs";

export type { CastEntry } from "./shotControls/shared";
export { readCast, readCharIds, writeCast } from "./shotControls/shared";

function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <div className="border-b border-ink-800/70 pb-0.5 text-note font-medium text-ink-300">{children}</div>
  );
}

export type ShotControlsProps = {
  shot: Shot;
  index: number;
  shots: Shot[];
  characters: Character[];
  /** 项目道具（手动补绑用） */
  propOptions?: { id: string; name: string }[];
  /** 统一落库（父做 upsert + reload；400ms 内合并由父处理） */
  onPatch: (patch: Partial<Shot>) => void;
  /** 打开 @资产 选择器，选中后父负责写入 character_ids */
  onOpenAssets?: () => void;
  /** 选参考视频，选中后父负责写入 reference_video */
  onPickReference?: () => void;
};

/** 卡片密度（2026-12-27）：标准=六段全展开可折叠；紧凑=只显示前三段，其余收进「更多」。 */
const DENSITY_KEY = "f2_shot_density";
type Density = "standard" | "compact";
function readDensity(): Density {
  try {
    return localStorage.getItem(DENSITY_KEY) === "compact" ? "compact" : "standard";
  } catch {
    return "standard";
  }
}

export function ShotControls({
  shot,
  index,
  shots,
  characters,
  propOptions,
  onPatch,
  onOpenAssets,
  onPickReference,
}: ShotControlsProps) {
  const charIds = useMemo(() => readCharIds(shot.character_ids), [shot.character_ids]);
  const cast = useMemo(() => readCast(shot.cast_state), [shot.cast_state]);
  const [density, setDensity] = useState<Density>(readDensity);
  const toggleDensity = useCallback(() => {
    setDensity((d) => {
      const next: Density = d === "compact" ? "standard" : "compact";
      try {
        localStorage.setItem(DENSITY_KEY, next);
      } catch {
        /* 隐私模式写不进就算 */
      }
      return next;
    });
  }, []);
  // 多卡同屏时跟随第一张的选择，避免一屏两种密度
  useEffect(() => {
    const onStorage = () => setDensity(readDensity());
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
  const compact = density === "compact";

  return (
    <div className="flex flex-col gap-3">
      <div className="flex justify-end">
        <button
          type="button"
          onClick={toggleDensity}
          className="f2-focus rounded px-1 text-micro text-ink-500 hover:text-ink-300"
          title={compact ? "展开台词、视频驱动与高级信息" : "只看镜头 / 画面 / 已配参考"}
        >
          {compact ? "展开更多 ▾" : "紧凑 ▴"}
        </button>
      </div>
      {/* ① 镜头：景别 / 机位 / 运镜 / 时长 + 连戏 */}
      <section className="space-y-2">
        <SectionLabel>镜头（景别 / 机位 / 运镜 / 时长）</SectionLabel>
        <TechRow shot={shot} onPatch={onPatch} />
        <ChainRow shot={shot} index={index} shots={shots} onPatch={onPatch} />
      </section>

      {/* ② 画面：描述 + 出场角色 / 场景 / 道具 */}
      <section className="space-y-2">
        <SectionLabel>画面（描述 / 出场角色 / 道具）</SectionLabel>
        <DescBlock
          shot={shot}
          charIds={charIds}
          characters={characters}
          propOptions={propOptions}
          onPatch={onPatch}
          onOpenAssets={onOpenAssets}
        />
      </section>

      {/* ③ 已配参考：可增删改，全部来自角色/场景/道具的资产参考图 */}
      <section className="space-y-2">
        <SectionLabel>已配参考（角色 / 场景 / 道具）</SectionLabel>
        <ShotRefs shot={shot} onPatch={onPatch} />
      </section>

      {compact ? (
        <details className="rounded-md border border-ink-800/70 bg-ink-950/30 px-2 py-1.5">
          <summary className="cursor-pointer select-none text-note text-ink-400">更多：台词与声音 · 视频驱动 · 站位轴线与连戏帧</summary>
          <div className="mt-2 space-y-3">
            <section className="space-y-2">
              <SectionLabel>台词与声音</SectionLabel>
              <DialogueBlock shot={shot} onPatch={onPatch} />
              <AudioRow shot={shot} onPatch={onPatch} />
              <VoiceRow shot={shot} />
            </section>
            <RefVideoRow shot={shot} onPatch={onPatch} onPickReference={onPickReference} />
            <section className="space-y-2">
              <SectionLabel>高级分镜信息：站位与轴线 · 连戏帧</SectionLabel>
              <CastAxis cast={cast} charIds={charIds} characters={characters} onPatch={onPatch} />
              {/* 2026-12-27 用户拍板：首/尾帧是「上一镜成片出来之后」接下一镜连戏用的，
                  不再放进视频驱动区默认展示；只有显式选「首帧图/首尾帧」驱动时才会真的送帧。 */}
              <div className="mt-1 rounded-md border border-ink-800/70 bg-ink-950/30 px-2 py-1.5">
                <div className="text-note text-ink-400">连戏首/尾帧（上一镜成片出来后才用）</div>
                <div className="mt-1">
                  <VideoFramesRow shot={shot} onPatch={onPatch} />
                </div>
              </div>
            </section>
          </div>
        </details>
      ) : (
        <>
          {/* ④ 台词与声音 */}
          <section className="space-y-2">
            <SectionLabel>台词与声音</SectionLabel>
            <DialogueBlock shot={shot} onPatch={onPatch} />
            <AudioRow shot={shot} onPatch={onPatch} />
            <VoiceRow shot={shot} />
          </section>

          {/* ⑤ 视频驱动方式（可选，默认收起；首/尾帧已挪进⑥高级信息） */}
          <RefVideoRow shot={shot} onPatch={onPatch} onPickReference={onPickReference} />

          {/* ⑥ 高级分镜信息（站位与轴线 + 连戏首/尾帧） */}
          <details className="rounded-md border border-ink-800/70 bg-ink-950/30 px-2 py-1.5">
            <summary className="cursor-pointer select-none text-note text-ink-400">高级分镜信息：站位与轴线 · 连戏帧</summary>
            <div className="mt-1.5 space-y-2">
              <CastAxis cast={cast} charIds={charIds} characters={characters} onPatch={onPatch} />
              {/* 2026-12-27 用户拍板：首/尾帧是连戏手段（上一镜成片→接下一镜），不是生视频的默认路径 */}
              <div className="rounded-md border border-ink-800/70 bg-ink-950/30 px-2 py-1.5">
                <div className="text-note text-ink-400">连戏首/尾帧（上一镜成片出来后才用）</div>
                <div className="mt-1">
                  <VideoFramesRow shot={shot} onPatch={onPatch} />
                </div>
              </div>
            </div>
          </details>
        </>
      )}
    </div>
  );
}
