/**
 * 岗位技能组：角色技能槽位（spec §4）。
 *
 * 形态：每个角色一行 —— 行首 6px 启用灯 + 角色名 + 等宽岗位 id + 可插拔技能包条。
 * 偏离推荐的行整体降一档明度，不加红字；插槽高 24 / 圆角 6：启用=浅底深字，禁用=透明 + 发丝线。
 * 只写前端偏好（skillPrefs），生效时机是下次生成，所以状态位固定写「下次生成生效」。
 */
import { useEffect, useMemo, useState } from "react";
import { BookOpen, RotateCcw } from "lucide-react";
import { Badge, Button, Card, SectionTitle } from "../../../components/ui";
import { api } from "../../../lib/api";
import { ROLES, SKILL_NAME } from "../../../lib/crew/roles";
import {
  effectiveSkills,
  hasOverride,
  isDeviated,
  loadOverrides,
  resetOverrides,
  saveOverrides,
} from "../../../lib/crew/skillPrefs";
import { FoldNote } from "../FoldNote";
import { SaveState } from "../SaveState";
import type { SettingsApi } from "../useSettings";

const LAMP = {
  full: "bg-[var(--color-signal-ok)]",
  partial: "bg-[var(--color-signal-warn)]",
  off: "bg-ink-600",
};

export function CrewSkillPanel({ s }: { s: SettingsApi }) {
  const { info } = s;
  const [ver, setVer] = useState(0);
  const [err, setErr] = useState("");
  const [saved, setSaved] = useState(false);
  const [lib, setLib] = useState<{ loaded: number; total: number } | null>(null);

  useEffect(() => {
    let alive = true;
    api
      .skillList()
      .then((r) => {
        if (alive) setLib({ loaded: r.items.filter((i) => i.loaded).length, total: r.count });
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const snap = useMemo(() => {
    void ver;
    return loadOverrides();
  }, [ver]);

  const commit = (role: string, next: string[]) => {
    const r = saveOverrides({ ...snap.overrides, [role]: next });
    setErr(r.ok ? "" : r.warn ?? "保存失败");
    setSaved(r.ok);
    setVer((v) => v + 1);
  };

  const toggle = (role: string, stage: string, on: boolean) => {
    const cur = effectiveSkills(role);
    commit(role, on ? [...cur, stage] : cur.filter((x) => x !== stage));
  };

  const resetRole = (role: string) => {
    const r = resetOverrides(role);
    setErr(r.ok ? "" : r.warn ?? "恢复失败");
    setSaved(r.ok);
    setVer((v) => v + 1);
  };

  return (
    <div className="flex flex-col gap-4">
      <SectionTitle band extra={<span className="text-body text-ink-500">取消勾选即视为禁用，只留通用铁律</span>}>
        岗位技能
      </SectionTitle>

      <Card className="space-y-2 rounded-card p-5">
        {/* 顶部 meta：生效时机 + 技能库加载数（数字等宽） */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="text-micro leading-4 text-ink-400">
            下次生成生效 · 技能库{" "}
            <span className="font-mono tabular-nums text-ink-200">{lib ? lib.loaded : "—"}</span>
            <span className="text-ink-600">/</span>
            <span className="font-mono tabular-nums text-ink-500">{lib ? lib.total : "—"}</span>{" "}
            个包已加载
          </span>
          <span className="ml-auto">
            <SaveState saved={saved} error={err} immediate={false} />
          </span>
        </div>

        {snap.warn ? (
          <div className="rounded-tag bg-amber-950/30 px-2 py-1 text-micro leading-4 text-amber-300">
            {snap.warn}
          </div>
        ) : null}

        <div className="divide-y divide-ink-800/60">
          {ROLES.map((role) => {
            const eff = effectiveSkills(role.station);
            const dev = isDeviated(role.station);
            const custom = hasOverride(role.station);
            const lamp = eff.length === 0 ? LAMP.off : dev.deviated ? LAMP.partial : LAMP.full;
            return (
              <div
                key={role.station}
                className={"flex h-10 items-center gap-3 " + (dev.deviated ? "opacity-80" : "")}
              >
                {/* 6px 启用灯：绿=全部启用 / 琥珀=偏离推荐 / 灰=全禁用 */}
                <span
                  className={cn2("h-1.5 w-1.5 shrink-0 self-center rounded-full", lamp)}
                  title={
                    eff.length === 0 ? "全部禁用：只按通用铁律干活" : dev.deviated ? "偏离推荐" : "全部启用"
                  }
                />

                <div className="flex w-[132px] shrink-0 items-center gap-2">
                  <span className="text-body font-medium text-ink-100">{role.name}</span>
                  <span className="font-mono text-micro text-ink-400">{role.station}</span>
                </div>

                {/* 可插拔技能包条：高 24 / 圆角 6 */}
                <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
                  {role.skills.length ? (
                    role.skills.map((stage) => {
                      const on = eff.includes(stage);
                      return (
                        <button
                          key={stage}
                          onClick={() => toggle(role.station, stage, !on)}
                          aria-pressed={on}
                          title={`${stage} · ${SKILL_NAME[stage]}（点击${on ? "禁用" : "启用"}）`}
                          className={
                            "f2-focus flex h-6 shrink-0 items-center rounded-tag px-2 text-micro leading-none transition-colors " +
                            (on
                              ? "bg-ink-800 text-ink-100"
                              : "border border-ink-800/70 bg-transparent text-ink-600 hover:text-ink-400")
                          }
                        >
                          {SKILL_NAME[stage]}
                          <span className="ml-1 font-mono text-micro opacity-60">{stage}</span>
                        </button>
                      );
                    })
                  ) : (
                    <span className="text-micro text-ink-500">无专属技能包 · 通用铁律</span>
                  )}
                </div>

                <div className={"flex shrink-0 items-center gap-2 " + (role.skills.length ? "" : "hidden")}>
                  {dev.deviated ? (
                    <Badge tone="warn">{dev.missing ? `少 ${dev.missing}` : `多 ${dev.extra}`}</Badge>
                  ) : null}
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={!custom}
                    onClick={() => resetRole(role.station)}
                    title="清空该角色的覆盖项，回到推荐"
                  >
                    <RotateCcw size={12} strokeWidth={1.5} /> 推荐
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={eff.length === 0}
                    onClick={() => commit(role.station, [])}
                    title="该角色只保留通用铁律"
                  >
                    全禁
                  </Button>
                </div>
              </div>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-ink-800 pt-2">
          <BookOpen size={18} strokeWidth={1.5} className="text-ink-500" />
          <span className="text-micro text-ink-400">
            技能库目录：<code className="font-mono text-ink-300">{info?.db_path ? "resources/skills" : "resources/skills"}</code>
          </span>
          <Button
            size="sm"
            variant="outline"
            onClick={() => window.dispatchEvent(new CustomEvent("f2-goto", { detail: "skills" }))}
          >
            打开技能库
          </Button>
          <span className="min-w-0 flex-1">
            <FoldNote text="注入点：多数阶段走 llm.rs 的 scene_system（scene → skills::stage_text）；出图/生视频走 prompt_build 的 prompt_method（meta.skill_stage 标明）；剧组窗口走 crew_intent。技能库 md 的改动需重启生效，角色勾选下次生成即生效。" />
          </span>
        </div>
      </Card>
    </div>
  );
}

/** 小工具：拼 className，空值自动跳过 */
function cn2(...parts: (string | false | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
}