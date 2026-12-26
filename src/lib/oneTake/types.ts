import type { Character, Episode, Project, Shot } from "../api";
import type { QuoteView } from "../crew/cost";
import type { OneTakeProgress, ProgressHint } from "./progress";

export interface OneTakeCtx {
  episode: Episode | null;
  project: Partial<Project> | null;
  shots: Shot[];
  characters: Character[];
}

export interface OneTakePlan {
  /** 没有已保存正文：一步都不执行 */
  needsScript: boolean;
  /** 镜头数为 0：先走自动分镜 */
  needsSplit: boolean;
  /** 预计拆出的镜头数（本地规则预估，拆完为准） */
  estimatedShots: number;
  /** 需要回填角色关联的镜头数（只补空的） */
  rebindCount: number;
  /** 需要出图的镜头数 */
  imageCount: number;
  /** 需要生视频的镜头数（有图无视频） */
  videoCount: number;
  /** 预计花费（元）；null = 拿不到单价 */
  cost: number | null;
  /** 逐路报价明细（单价 / 计费单位 / 调用次数 / 估算金额，无刊例的那路是「未知」） */
  costRows: QuoteView[];
  /** 描述里没有角色名、需要模型判断出场角色的镜数（0 = 不出现该行） */
  modelCastCount: number;
  /** 本集还没有角色表：回填关联无从进行 */
  charactersEmpty: boolean;
}

/** 模型判定的一条结果（已过白名单，只含本集角色 id） */
export interface CastGuessRow {
  indexNo: number;
  shotId: string;
  /** 描述摘要：清单里给用户看这一镜讲什么 */
  desc?: string;
  characterIds: string[];
  /** 角色名，供清单显示；查不到名字时回落 id */
  names: string[];
  why?: string;
}

export interface CastGuess {
  rows: CastGuessRow[];
  /** 模型没判出来的镜号（保持未绑定） */
  failed: number[];
}

/** 事后集中返工的一条：镜头号 + 原因 + 建议动作 */
export interface OneTakeReworkItem {
  shot_no: string;
  reason: string;
  advice: string;
}

export interface OneTakeHooks {
  /** 一行进度，如「回填关联 3/20」「出图 5/11」 */
  onStep(text: string): void;
  /** G-11 结构化进度（步骤总数/已完成/百分比/ETA）；不传时只走 onStep */
  onProgress?(p: OneTakeProgress): void;
  /** 确认卡上的预案数量，用于在第一步之前就给出接近真实的总步数 */
  hint?: ProgressHint;
  /** 重新读镜头（每步之后都要拿最新数据） */
  reload(): Promise<Shot[]>;
  /** 用户点了停止：在当前这一镜结束后收手 */
  stopped?(): boolean;
  /**
   * 本地回填后仍无绑定的镜头：把模型判定结果交给用户确认。
   * 返回 null = 跳过模型判定（该批镜头保持空绑定，流程继续）。
   * G-27 零确认档不传此钩子，改用 rework 收集未判定项。
   */
  confirmCast?(guess: CastGuess): Promise<CastGuessRow[] | null>;
  /**
   * G-27「我只要成片」：不弹任何确认、不中途打断，把跳过/失败项逐条记进待返工清单。
   * 纯收集回调，不改流程控制。
   */
  onRework?(item: OneTakeReworkItem): void;
}

export interface OneTakeResult {
  ok: boolean;
  text: string;
  split: number;
  rebind: number;
  /** 模型判定后写入的镜头数 */
  modelCast: number;
  images: number;
  videos: number;
  /** 零确认档的收尾汇总：镜头号 + 原因 + 建议动作 */
  rework: OneTakeReworkItem[];
}
