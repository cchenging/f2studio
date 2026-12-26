import type { Job, Pending } from "./types";
import type { CrewCtx } from "../actions";


export const DAG: Job[] = [
  { crew: "writer", title: "设定与分集规划", steps: ["setting", "plan"], skills: ["setting", "plan"] },
  { crew: "writer", title: "本集大纲与正文", steps: ["outline", "script"], skills: ["outline", "script"] },
  { crew: "art", title: "造型定锚与参考图", steps: ["costume", "refimg"], skills: ["costume", "asset"] },
  { crew: "storyboard", title: "定妆门控与分镜", steps: ["dress", "shots"], skills: ["shot"] },
  { crew: "review", title: "连戏审查（出图前）", steps: ["review"], skills: ["review"] },
  { crew: "av", title: "镜头出图与生视频", steps: ["images", "videos"], skills: ["image", "video"], costly: true },
  // 合成没有专属技能包：剪辑只按通用铁律干活，这里明确留空，别硬塞一个不相干的 stage
  { crew: "editor", title: "合成成片", steps: [], skills: [] },
];

/**
 * 派单层的运行态：当前挂起的确认点与停止标记。
 * 这些值必须跨文件共享，因此收在一个对象里，各步通过 dstate 读写。
 */
export const dstate: { pending: Pending | null; stopFlag: boolean } = { pending: null, stopFlag: false };

export const hasPending = () => dstate.pending !== null;
export const resetDispatch = () => {
  dstate.pending = null;
  dstate.stopFlag = false;
};
