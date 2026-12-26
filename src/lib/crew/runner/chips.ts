import { ACTIONS, stationOf, type ActionArgs, type CrewAction, type CrewCtx, type NeedKey } from "../actions";

export const NEED_TEXT: Record<NeedKey, string> = {
  project: "还没选项目。左边挑一个项目再发这句。",
  episode: "还没选集。先在上面选一集。",
  shot: "先说清是哪一镜：在分镜页选中一镜再发这句。",
  task: "现在没有可操作的任务，先跑一次出图或生成。",
  asset: "还没选素材。",
  script: "还没打开剧本。",
};

/**
 * 可点动作（chips）：必须全部是 ACTIONS 内的合法 id —— 表外动作点了也没反应，等于假按钮。
 * 加一条运行时断言：目录里找不到的 id 直接抛错，绝不让它出现在界面上。
 */
const CHIP_CANDIDATES = ["shot.regenerate", "task.retryAll", "run.pause", "run.resume", "run.stop", "status.report"];

function assertInCatalog(ids: string[]): string[] {
  const bad = ids.filter((id) => !ACTIONS[id]);
  if (bad.length) {
    throw new Error(`chips 含表外动作（ACTIONS 里不存在）：${bad.join("、")}`);
  }
  return ids;
}

export const CHIPS = assertInCatalog(CHIP_CANDIDATES);

/** 失败兜底文案里点名的那几个按钮，与 chips 同源，避免两处漂移 */
export const chipHint = () => CHIPS.map((id) => ACTIONS[id]?.label ?? id).join(" / ");
