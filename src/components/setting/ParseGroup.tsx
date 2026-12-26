import React from "react";
import { Badge } from "../ui";

/** 解析结果的分卡容器：角色 / 道具 / 场景 三块同序同构，空的那块给一句话而不是留空白。 */
export function ParseGroup({ title, count, empty, children }: { title: string; count: number; empty: string; children: React.ReactNode }) {
  return (
    <div className="rounded-md bg-ink-950/40 p-2">
      <div className="mb-1 flex items-center gap-1.5">
        <span className="text-micro font-medium text-ink-300">{title}</span>
        <Badge tone={count ? "ok" : "neutral"}>{count}</Badge>
      </div>
      {count ? <div className="space-y-1">{children}</div> : <p className="text-micro text-ink-600">{empty}</p>}
    </div>
  );
}
