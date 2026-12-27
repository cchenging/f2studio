import type { FlowFacts, FlowState, FlowStep } from "./types";
import { staleNotesOf } from "./stale";
import { pickNextStep } from "./next";
import type { WorkspaceKey } from "../../store";

const NO_EPISODE = "还没有剧集：先到「项目设定」页的分集规划建一集";

/**
 * 生成五段流程的解锁状态。
 *
 * 各步的放行门槛刻意写得宽松（只看「有没有东西可做」），原因：
 * 1. 分镜页本身是拆镜入口，如果要求先定妆才能拆镜，而现有数据的定妆进度又是
 *    按「镜头绑定角色」统计的，就会形成死锁；
 * 2. 分镜制作页要求有镜头是硬性的（没镜头就真的没有任何按钮可点）；
 * 3. 合成页要求至少有一镜满足合成条件，否则点合成必然报错，属于无意义入口。
 */
export function deriveFlow(f: FlowFacts): FlowState {
  const steps: FlowStep[] = [];

  // ① 剧本：有剧集就能写
  steps.push({
    key: "writing",
    label: "剧本创作",
    lock: f.hasEpisode ? "" : NO_EPISODE,
    todo: f.hasScript ? "" : "本集正文还是空的",
  });

  // ② 角色与场景：角色是项目级资产，定妆不依赖正文，有剧集即放行
  steps.push({
    key: "casting",
    label: "角色与场景",
    lock: f.hasEpisode ? "" : NO_EPISODE,
    todo: f.assetsReady > 0 ? "" : "还没有角色/场景完成参考图采用",
  });

  // ③ 分镜：没有正文就无从拆镜
  steps.push({
    key: "storyboard",
    label: "分镜制作",
    // 2026-12-17：按 PRD「分步把关、不拦路」——有没有正文只做提示（todo），不再锁死入口
    lock: f.hasEpisode ? "" : NO_EPISODE,
    todo: f.shotTotal > 0 ? "" : "本集还没有镜头",
  });

  // ④ 分镜制作：没有镜头就没有任何可出图 / 配音的对象
  steps.push({
    key: "shoot",
    label: "分镜制作",
    lock: f.hasEpisode ? "" : NO_EPISODE,
    todo:
      f.shotTotal <= 0
        ? "还没有镜头"
        : f.imageOk >= f.shotTotal && f.videoOk >= f.shotTotal && f.audioOk >= f.shotTotal
          ? ""
          : `静帧 ${f.imageOk}/${f.shotTotal} · 视频 ${f.videoOk}/${f.shotTotal} · 配音 ${f.audioOk}/${f.shotTotal}`,
  });

  // ⑤ 成片：至少要有一镜满足合成条件，否则点「合成」只会失败
  steps.push({
    key: "compose",
    label: "合成出片",
    lock: f.hasEpisode ? "" : NO_EPISODE,
    todo: f.hasCompose ? "" : "还没有成片",
  });

  const locks: Partial<Record<WorkspaceKey, string>> = {};
  for (const s of steps) if (s.lock) locks[s.key] = s.lock;

  return {
    steps,
    locks,
    nextKey: pickNextStep(f, steps),
    allDone: f.hasCompose,
    staleNotes: staleNotesOf(f),
  };
}
