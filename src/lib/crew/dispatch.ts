/** 派单层：DAG 与运行态在 dispatch/state，工单执行在 dispatch/job|pump，对外入口在这里聚合。 */
export type { Job } from "./dispatch/types";
export { DAG, dstate, hasPending, resetDispatch } from "./dispatch/state";
export { jobDag, runOne, dispatchAuto, resumeDispatch, stopDispatch } from "./dispatch/control";
