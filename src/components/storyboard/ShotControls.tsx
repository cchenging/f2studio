/** ShotControls：卡片右栏控件（卡与抽屉共用）。上半 = 拍摄技巧 / 连戏 / 站位轴线 / 画面描述 / 生视频参考 */
/** 下半 = 台词 / 声音 / 音效面板 / 已有配音；各区已拆到 shotControls/sections，本文件只做装配与 cast 解析 */
import { useMemo, type ReactNode } from "react";
import type { Character, Shot } from "../../lib/api";
import { CastAxis } from "./shotControls/sections/CastAxis";
import { ChainRow } from "./shotControls/sections/ChainRow";
import { DescBlock } from "./shotControls/sections/DescBlock";
import { DialogueBlock } from "./shotControls/sections/DialogueBlock";
import { AudioRow } from "./shotControls/sections/AudioRow";
import { RefVideoRow } from "./shotControls/sections/RefVideoRow";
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

  return (
    <div className="flex flex-col gap-3">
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

      {/* ④ 台词与声音 */}
      <section className="space-y-2">
        <SectionLabel>台词与声音</SectionLabel>
        <DialogueBlock shot={shot} onPatch={onPatch} />
        <AudioRow shot={shot} onPatch={onPatch} />
        <VoiceRow shot={shot} />
      </section>

      {/* ⑤ 视频驱动与首尾帧（可选，默认收起） */}
      <RefVideoRow shot={shot} onPatch={onPatch} onPickReference={onPickReference} />

      {/* ⑥ 高级分镜信息（站位与轴线） */}
      <details className="rounded-md border border-ink-800/70 bg-ink-950/30 px-2 py-1.5">
        <summary className="cursor-pointer select-none text-note text-ink-400">高级分镜信息：站位与轴线</summary>
        <div className="mt-1.5">
          <CastAxis cast={cast} charIds={charIds} characters={characters} onPatch={onPatch} />
        </div>
      </details>
    </div>
  );
}
