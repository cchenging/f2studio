/**
 * NF-13 团队角色视图（设置 → 团队角色）：
 * 选一个角色（导演 / 编剧 / 后期），只显示该角色关心的流程步骤。
 * 纯本地偏好（后端 `team_role_get` / `team_role_set` 写 `prefs/team_role.json`），
 * 不调外部模型、不新增依赖、不新增账号体系。
 */
import { useCallback, useEffect, useState } from "react";
import { Loader2, Users } from "lucide-react";
import { api } from "../../../lib/api";
import {
  DEFAULT_ROLE_PREF,
  normalizeRolePref,
  roleSummary,
  type TeamRoleOption,
  type TeamRolePref,
} from "../../../lib/teamRole";

type Option = TeamRoleOption;

export function TeamRolePanel() {
  const [pref, setPref] = useState<TeamRolePref>(DEFAULT_ROLE_PREF);
  const [roles, setRoles] = useState<Option[]>([]);
  const [busy, setBusy] = useState<string>("");
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    try {
      const r = await api.teamRoleGet();
      setPref(normalizeRolePref(r?.pref));
      setRoles(Array.isArray(r?.roles) ? r.roles : []);
      setErr("");
    } catch (e) {
      setErr(`读取角色偏好失败：${String(e instanceof Error ? e.message : e)}`);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const pick = useCallback(
    async (key: string) => {
      if (busy) return;
      setBusy(key);
      setErr("");
      try {
        const r = await api.teamRoleSet(key);
        const next = normalizeRolePref(r?.pref);
        setPref(next);
        if (Array.isArray(r?.roles) && r.roles.length > 0) setRoles(r.roles);
        // 通知外壳立即按新角色过滤流程条 / 侧栏
        window.dispatchEvent(new CustomEvent("f2-team-role", { detail: { pref: next } }));
      } catch (e) {
        setErr(`保存角色偏好失败：${String(e instanceof Error ? e.message : e)}`);
      } finally {
        setBusy("");
      }
    },
    [busy],
  );

  return (
    <div className="flex max-w-[720px] flex-col gap-3">
      <div className="flex items-center gap-2 text-body font-medium text-ink-100">
        <Users size={16} strokeWidth={1.5} />
        团队角色视图
        <span className="text-micro font-normal text-ink-500">{roleSummary(pref, roles)}</span>
      </div>
      <p className="text-micro leading-5 text-ink-400">
        按角色过滤界面元素：只显示该角色关心的步骤。纯本地偏好（存数据目录 <code>prefs/team_role.json</code>），
        不新增账号体系、不做权限校验，随时可切回「导演」看全流程。
      </p>

      {err ? <p className="text-micro text-[var(--color-signal-err)]">{err}</p> : null}

      <div className="flex flex-col gap-2">
        {roles.length === 0 ? (
          <div className="flex items-center gap-2 text-micro text-ink-500">
            <Loader2 size={12} className="animate-spin" /> 正在读取角色…
          </div>
        ) : (
          roles.map((r) => {
            const on = pref.role === r.key;
            return (
              <button
                key={r.key}
                type="button"
                disabled={Boolean(busy)}
                onClick={() => void pick(r.key)}
                className="f2-focus flex items-start gap-3 rounded-ctl border border-ink-800 bg-ink-850 px-3 py-2 text-left transition-colors hover:bg-ink-800 disabled:opacity-60"
                style={on ? { borderColor: "var(--color-ember-500)" } : undefined}
              >
                <span
                  className="mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-full border"
                  style={{
                    borderColor: on ? "var(--color-ember-500)" : "var(--color-ink-500)",
                    background: on ? "var(--color-ember-500)" : "transparent",
                  }}
                  aria-hidden="true"
                />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2 text-body text-ink-100">
                    {r.label}
                    {on ? <span className="text-micro text-ink-500">当前角色</span> : null}
                    {busy === r.key ? <Loader2 size={12} className="animate-spin text-ink-400" /> : null}
                  </span>
                  <span className="mt-0.5 block text-micro text-ink-400">{r.desc}</span>
                </span>
              </button>
            );
          })
        )}
      </div>

      <p className="text-micro text-ink-500">
        当前可见步骤：
        {pref.visible_flow_tabs.length === 0
          ? "全流程（项目设定 / 剧本创作 / 角色与场景 / 分镜制作 / 合成出片）"
          : pref.visible_flow_tabs
              .map((t) => ({ config: "项目设定", script: "剧本创作" } as Record<string, string>)[t] ?? t)
              .join(" / ")}
      </p>
    </div>
  );
}
