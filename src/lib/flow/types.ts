import type { WorkspaceKey } from "../../store";

/** 参与阶段限制的工作区（其余如首页 / 美术 / 场务 / 技能包 / 设置不设限） */
export type FlowStepKey = "writing" | "casting" | "storyboard" | "shoot" | "compose";

export const FLOW_STEP_KEYS: FlowStepKey[] = ["writing", "casting", "storyboard", "shoot", "compose"];

/** 阶段判定所需的全部事实，一律由调用方从既有 plan.stats / episode 里取，不额外请求 */
export interface FlowFacts {
  /** 当前是否选中了剧集（没有剧集，所有剧集级阶段都无从操作） */
  hasEpisode: boolean;
  /** 本集正文是否非空 */
  hasScript: boolean;
  /** 本集未删除的镜头总数（stats.total） */
  shotTotal: number;
  /** 绑定的角色已全部定妆的镜数（stats.cast_ready） */
  castReady: number;
  /** 没绑任何角色的镜数（stats.unbound） */
  unboundShots: number;
  /**
   * 「角色与场景」这一步自己的产物：项目里角色 + 场景资产的总数与已就绪数。
   * 只用于判断『角色与场景』是否完成（资产只管资产，不被镜头绑定反卡）。
   * 口径同 assets::readiness：提示词已写 + 已采用参考图 = 就绪。
   */
  assetsTotal: number;
  assetsReady: number;
  imageOk: number;
  videoOk: number;
  audioOk: number;
  /** 满足合成条件的镜数（stats.can_compose） */
  canCompose: number;
  /** 本集是否已有成片 */
  hasCompose: boolean;
  /**
   * 本集过期（脏）节点的 key 列表，取自 `episode_staleness_report` 的 stale_keys。
   * 只放确定过期的（stale），unknown 不算——unknown 是「核不了」，不是「坏了」。
   */
  staleKeys: string[];
  /**
   * key → 后端给的具体过期原因（report.nodes[].detail），有就优先展示。
   * 为什么需要它：光凭 stale_keys 只能说「分镜改过」，可实际原因可能是角色外观变了，
   * 说成「改过」会把人往错的方向引；detail 是后端逐镜算出来的原话，照抄才不会误导。
   */
  staleDetails?: Record<string, string>;
}

export interface FlowStep {
  key: FlowStepKey;
  label: string;
  /** 锁定原因；空串 = 可以进入 */
  lock: string;
  /** 当前这一步「还差什么」的一句话（未锁定时也可能有值，用于结果回填） */
  todo: string;
}

export interface FlowState {
  steps: FlowStep[];
  /** workspace → 锁定原因（未锁的工作区不出现） */
  locks: Partial<Record<WorkspaceKey, string>>;
  /** 下一个该去的阶段（首个未完成的步骤）；全部完成时为 null */
  nextKey: FlowStepKey | null;
  /** 全部完成 */
  allDone: boolean;
  /**
   * 上游已变、下游产出可能作废的提示（为空 = 没有确定过期的节点）。
   * 与 locks 分开：过期**不锁门**（用户仍可以进去看旧产物），只在流程条上明说，
   * 免得他按旧分镜一路走到出片，最后才发现素材是按旧正文做的。
   */
  staleNotes: FlowStaleNote[];
}

/** 一条「上游已变」提示：一句话 + 该去哪个阶段处理 */
export interface FlowStaleNote {
  /** 过期节点 key（script / outline / shots / images / videos / compose / setting） */
  node: string;
  /** 节点中文名，用于徽章文案 */
  label: string;
  /** 完整说明（一句），写清「什么变了、哪些产出作废、去哪一步重算」 */
  text: string;
  /** 处理这件事该去的阶段（走侧栏名，用户照着点） */
  goto: WorkspaceKey;
  /**
   * 严重度（同 STALE_RULES.rank）：0 = 不处理就会产出废片，1 = 已有产物作废，2 = 建议核对。
   * 调用方据此决定「要不要拦一下」：只有 0 才值得把「下一步」按钮改写成「先处理」，
   * 2 类（大纲 / 设定变了）顶多提示，硬拦会让人觉得动不动就不让走。
   */
  rank: number;
}
