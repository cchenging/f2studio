

/** 失败计数与串行链：跨文件共享的运行态，因此收在 rstate 对象里 */
export const fails = new Map<string, number>();
export const MAX_FAILS = 2;
export const failKey = (t: string) => t.replace(/\s+/g, "").slice(0, 80);

/** 现场摘要：让模型知道「这镜」「这集」指谁，也让它看见有没有失败任务 */
export function failedSummary(tasks: Record<string, unknown>[]): string {
  const bad = tasks.filter((t) => ["failed", "action_required"].includes(String(t.status)));
  if (!bad.length) return "（没有失败任务）";
  const head = bad
    .slice(0, 5)
    .map((t) => `${String(t.kind ?? "任务")}（${String(t.id ?? "").slice(-6)}）`)
    .join("、");
  return bad.length > 5 ? `${head} 等 ${bad.length} 条` : head;
}

export const rstate: { chain: Promise<void>; aborted: boolean } = {
  chain: Promise.resolve(),
  aborted: false,
};


/** 串行：所有动作排队，前一个结束才轮到下一个 */
export function enqueue(fn: () => Promise<void>) {
  rstate.chain = rstate.chain.then(fn, fn);
  return rstate.chain;
}

/** 停止位：停止后排队中的动作一律不执行；说「继续」或重新开跑才解除 */
export const isAborted = () => rstate.aborted;
export const resetAbort = () => {
  rstate.aborted = false;
};
