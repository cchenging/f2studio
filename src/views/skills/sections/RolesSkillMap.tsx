/**
 * 技能包页 · 角色 ↔ 技能包：剧组每个角色搭档哪些技能包，点技能包直接查看全文。
 */
import { Users } from "lucide-react";
import { Card } from "../../../components/ui";
import { ROLES, SKILL_NAME } from "../../../lib/crew/roles";

export function RolesSkillMap({ onPick }: { onPick: (stage: string) => void }) {
  return (
    <Card className="space-y-2 px-3.5 py-3">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-micro">
        <Users size={13} className="text-ember-400" />
        <span className="text-ink-200">角色 ↔ 技能包</span>
        <span className="text-ink-500">剧组 7 个角色各自搭档的 stage（与后端 skills.rs 的 STAGES 一一对应）</span>
      </div>
      <div className="grid gap-1.5 sm:grid-cols-2">
        {ROLES.map((r) => (
          <div
            key={r.station}
            className="flex flex-wrap items-baseline gap-x-2 gap-y-1 rounded-md bg-ink-850/60 px-2.5 py-1.5"
          >
            <span className="text-body font-medium text-ink-100">@{r.name}</span>
            <span className="font-mono text-micro text-ink-600">{r.station}</span>
            <span className="min-w-0 flex-1 truncate text-micro text-ink-400" title={r.duty}>
              {r.duty}
            </span>
            <span className="flex flex-wrap items-center gap-1">
              {r.skills.length ? (
                r.skills.map((sk) => (
                  <button
                    key={sk}
                    onClick={() => onPick(sk)}
                    title={`查看 ${sk} 技能包：${SKILL_NAME[sk]}`}
                    className="f2-focus rounded px-1.5 py-0.5 text-micro text-amber-300 hover:bg-amber-950/40"
                  >
                    {SKILL_NAME[sk]}
                    <span className="ml-1 font-mono text-micro text-ink-500">{sk}</span>
                  </button>
                ))
              ) : (
                <span className="text-micro text-ink-500">通用铁律</span>
              )}
            </span>
          </div>
        ))}
      </div>
    </Card>
  );
}