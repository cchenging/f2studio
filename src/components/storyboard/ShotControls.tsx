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

  // 2026-12-28 用户拍板：分镜卡全部信息平铺展示，不再折叠隐藏——
  // 拆镜时已把动作/情绪/光位/站位等写全；没有的字段留空由人工补，但位置必须都在。
  return (
    <div className="flex flex-col gap-3">
      {/* ① 镜头：景别 / 机位 / 运镜 / 时长 + 连戏 */}
      <section className="space-y-2" id="wb-sec-tech">
        <SectionLabel>镜头（景别 / 机位 / 运镜 / 时长）</SectionLabel>
        <TechRow shot={shot} onPatch={onPatch} />
        <ChainRow shot={shot} index={index} shots={shots} onPatch={onPatch} />
      </section>

      {/* ② 画面：描述 + 动作 / 情绪 / 光位 / 出场角色 / 道具 */}
      <section className="space-y-2" id="wb-sec-desc">
        <SectionLabel>画面（描述 / 动作 / 情绪 / 光位 / 出场角色 / 道具）</SectionLabel>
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
      <section className="space-y-2" id="wb-sec-refs">
        <SectionLabel>已配参考（角色 / 场景 / 道具）</SectionLabel>
        <ShotRefs shot={shot} onPatch={onPatch} />
      </section>

      {/* ④ 台词与声音 */}
      <section className="space-y-2" id="wb-sec-voice">
        <SectionLabel>台词与声音</SectionLabel>
        <DialogueBlock shot={shot} onPatch={onPatch} />
        <AudioRow shot={shot} onPatch={onPatch} />
        <VoiceRow shot={shot} />
      </section>

      {/* ⑤ 视频驱动方式（默认按资产参考；首/尾帧在⑥连戏区） */}
      <div id="wb-sec-adv" className="scroll-mt-2 space-y-3">
        <RefVideoRow shot={shot} onPatch={onPatch} onPickReference={onPickReference} />

        {/* ⑥ 站位轴线与连戏帧（平铺，不折叠；连戏帧来自上一镜成片，没有就空着） */}
        <section className="space-y-2">
          <SectionLabel>站位与轴线 · 连戏帧（连戏帧来自上一镜成片）</SectionLabel>
          <CastAxis cast={cast} charIds={charIds} characters={characters} onPatch={onPatch} />
          <VideoFramesRow shot={shot} onPatch={onPatch} />
        </section>
      </div>
    </div>
  );
}
