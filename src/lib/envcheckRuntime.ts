/**
 * G-15 环境体检的运行时状态（模块级单例）：启动时后台跑一次，结果供顶部提醒与设置页共用。
 * 并发调用复用同一个在途请求；失败只记错误，不抛到界面线程。
 */
import { api } from "./api";
import { buildEnvReport, type EnvReport } from "./envcheck";

export interface EnvCheckState {
  report: EnvReport | null;
  loading: boolean;
  error: string;
  /** 最近一次完成体检的时间戳（毫秒），用于提醒是否已被用户忽略 */
  at: number;
}

const initial: EnvCheckState = { report: null, loading: false, error: "", at: 0 };
let state: EnvCheckState = initial;
const subs = new Set<() => void>();

function emit(patch: Partial<EnvCheckState>) {
  state = { ...state, ...patch };
  for (const fn of subs) fn();
}

export function subscribeEnvCheck(fn: () => void): () => void {
  subs.add(fn);
  return () => {
    subs.delete(fn);
  };
}

export function getEnvCheckState(): EnvCheckState {
  return state;
}

let inflight: Promise<EnvReport | null> | null = null;

/** 执行一次体检并更新共享状态；已有在途请求时直接复用 */
export function runEnvCheck(): Promise<EnvReport | null> {
  if (inflight) return inflight;
  emit({ loading: true, error: "" });
  const p: Promise<EnvReport | null> = api
    .envCheck()
    .then((facts) => {
      const report = buildEnvReport(facts);
      emit({ report, loading: false, at: Date.now() });
      return report;
    })
    .catch((e: unknown) => {
      emit({ loading: false, error: e instanceof Error ? e.message : String(e) });
      return null;
    })
    .finally(() => {
      inflight = null;
    });
  inflight = p;
  return p;
}
