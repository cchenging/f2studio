/** ShotControls：卡片右栏控件（卡与抽屉共用）。上半 = 拍摄技巧 / 连戏 / 站位轴线 / 画面描述 / 生视频参考 */
/** 下半 = 台词 / 声音 / 音效面板 / 已有配音；各区已拆到 shotControls/sections，本文件只做装配与 cast 解析 */
import { useMemo } from "react";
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

export type { CastEntry } from "./shotControls/shared";
export { readCast, readCharIds, writeCast } from "./shotControls/shared";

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
    <div className="flex flex-col gap-2">
      {/* 拍摄技巧 */}
      <TechRow shot={shot} onPatch={onPatch} />

      {/* 连戏 */}
      <ChainRow shot={shot} index={index} shots={shots} onPatch={onPatch} />

      {/* 站位与轴线（折叠） */}
      <CastAxis cast={cast} charIds={charIds} characters={characters} onPatch={onPatch} />

      {/* 画面描述 + @资产 */}
      <DescBlock
        shot={shot}
        charIds={charIds}
        characters={characters}
        propOptions={propOptions}
        onPatch={onPatch}
        onOpenAssets={onOpenAssets}
      />

      {/* 生视频参考 */}
      <RefVideoRow shot={shot} onPatch={onPatch} onPickReference={onPickReference} />

      {/* 台词 */}
      <DialogueBlock shot={shot} onPatch={onPatch} />

      {/* 声音 */}
      <AudioRow shot={shot} onPatch={onPatch} />

      {/* 已有配音 */}
      <VoiceRow shot={shot} />
    </div>
  );
}
