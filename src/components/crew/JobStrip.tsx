/**
 * 工单条：按 DAG 顺序逐个岗位显示「@视听 出图 3/12」。
 * 自己订阅店（不再让宿主喂 props），所以 CrewPanel 一行就能挂上；
 * 5 个主岗位逐个出现，没开工的就是「待命」，跑过的写清做到第几单。
 */
import React, { useSyncExternalStore } from "react";
import { DAG } from "../../lib/crew/dispatch";
import { roleOf, skillNames } from "../../lib/crew/roles";
import { getState, subscribe } from "../../lib/crew/store";

/** 5 个岗位（DAG 顺序）。审查是出图前的门禁工单，状态并在「视听」那条里 */
const ORDER = [
  { crew: "writer", name: "编剧", duty: "写" },
  { crew: "art", name: "美术", duty: "造型" },
  { crew: "storyboard", name: "分镜", duty: "拆镜" },
  { crew: "av", name: "视听", duty: "出图" },
  { crew: "editor", name: "剪辑", duty: "合成" },
];

const GRAY = "var(--f2-t3)";
const RUN = "var(--color-emerald-500)";
const OK = "var(--color-signal-ok)";
const ERR = "var(--color-signal-err)";

export function JobStrip() {
  const state = useSyncExternalStore(subscribe, getState);
  const msgs = state.msgs;

  const jobsOf = (crew: string) => msgs.filter((m) => m.kind === "job" && m.jobId === crew);
  const totalOf = (crew: string) => DAG.filter((j) => j.crew === crew).length;
  const reviewed = jobsOf("review").some((m) => m.status === "done");
  /** 出图进度按任务表算：已完成 image 任务 / image 任务总数 */
  const imgs = state.tasks.filter((t) => String(t.kind) === "image");
  const imgDone = imgs.filter((t) => String(t.status) === "completed").length;

  const cells = ORDER.map((p) => {
    // 技能包名：@视听 后面跟「出图·生视频」，没配包的就写「通用铁律」
    const role = roleOf(p.crew);
    const kit = role ? skillNames(role.skills).join("·") || "通用铁律" : "通用铁律";
    const list = jobsOf(p.crew);
    const done = list.filter((m) => m.status === "done").length;
    const total = Math.max(totalOf(p.crew), list.length, 1);
    if (list.some((m) => m.status === "failed")) {
      return { key: p.crew, name: p.name, kit, tone: ERR, text: `卡住 ${done}/${total}`, title: "这张工单失败了" };
    }
    if (list.some((m) => m.status === "running")) {
      const tag = p.crew === "av" && reviewed ? "审查已过 · 出图中" : `${p.duty}中`;
      const prog = p.crew === "av" && imgs.length ? `${imgDone}/${imgs.length}` : `${done}/${total}`;
      return { key: p.crew, name: p.name, kit, tone: RUN, text: `${tag} ${prog}`, title: `${kit} 技能包` };
    }
    if (!list.length) {
      return { key: p.crew, name: p.name, kit, tone: GRAY, text: "待命", title: `${kit} 技能包 · 还没轮到` };
    }
    if (done >= totalOf(p.crew)) {
      return { key: p.crew, name: p.name, kit, tone: OK, text: `完成 ${done}/${total}`, title: `${kit} 技能包 · 跑完了` };
    }
    return { key: p.crew, name: p.name, kit, tone: GRAY, text: `排队 ${done}/${total}`, title: `${kit} 技能包 · 排在后面` };
  });

  return (
    <div className="border-b border-[var(--f2-glass-line)] px-3 py-1">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-micro leading-4">
        {cells.map((c) => (
          <span key={c.key} title={c.title} className="whitespace-nowrap tabular-nums" style={{ color: c.tone }}>
            @{c.name}
            <span className="ml-1 text-micro opacity-70">{c.kit}</span> {c.text}
          </span>
        ))}
      </div>
    </div>
  );
}