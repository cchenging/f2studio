/**
 * 任务事件总线：后端 job 状态一变就广播 `job_event`，各页据此失效重取。
 *
 * 为什么需要：出图 / 生视频 / 配音都是「提交即返回」，此前只有「任务」面板开着时才轮询 2.5s，
 * 批量出图必须等整批结束才刷新一次；在任务页看到 completed，回到资产库 / 角色与场景页仍是旧图，
 * 跨页没有联动。现在后端在 `task::begin` / `task::settle` 统一广播，前端按需订阅。
 *
 * 合并策略：一批任务（如三视图一次 3 张、批量 20 镜）在 250ms 内同时落库时只触发一次刷新，
 * 避免 N 个任务打 N 次回查。
 */
import type { UnlistenFn } from "@tauri-apps/api/event";

export type JobEvent = {
  id: string;
  status: string;
  path?: string | null;
  message?: string | null;
};

type Handler = (events: JobEvent[]) => void;

const handlers = new Set<Handler>();
let attached = false;
let unlisten: UnlistenFn | null = null;
let buffer: JobEvent[] = [];
let timer: number | null = null;

/** 合并窗口：同一批任务一起落库只刷一次 */
const FLUSH_MS = 250;

function flush() {
  timer = null;
  const batch = buffer;
  buffer = [];
  if (!batch.length) return;
  for (const h of Array.from(handlers)) {
    try {
      h(batch);
    } catch {
      /* 单个订阅者出错不影响其他页 */
    }
  }
}

let attaching: Promise<void> | null = null;

async function attach() {
  if (attached) return;
  // 并发调用共用同一次 listen：以前 attached 先置 true，两个并发调用会各注册一次监听，
  // 后一次的 unlisten 覆盖前一次，前者永远泄漏。
  if (attaching) return attaching;
  attaching = (async () => {
    try {
      const { listen } = await import("@tauri-apps/api/event");
      const off = await listen<JobEvent>("job_event", (e) => {
      const p = e.payload;
      if (!p || !p.id) return;
      buffer.push(p);
        if (timer == null) timer = window.setTimeout(flush, FLUSH_MS);
      });
      unlisten = off;
      attached = true;
    } catch {
      // 浏览器预览模式没有 Tauri 事件：静默退化，页面仍可按原轮询工作
      attached = false;
    } finally {
      attaching = null;
    }
  })();
  return attaching;
}

/** 订阅任务事件（已按 250ms 合并）。返回取消订阅函数。 */
export function onJobEvent(h: Handler): () => void {
  handlers.add(h);
  void attach();
  return () => {
    handlers.delete(h);
  };
}

/** 撤掉底层监听（退出登录 / 页面全卸载时调用；正常页面用返回的解绑函数即可） */
export function detachJobEventBridge() {
  handlers.clear();
  unlisten?.();
  unlisten = null;
  attached = false;
  buffer = [];
  if (timer != null) window.clearTimeout(timer);
  timer = null;
}