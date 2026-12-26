import type { TeamRoleOption, TeamRolePref } from "../../teamRole";
import { invoke } from "../core";

/** NF-13 团队角色偏好：纯本地 view 过滤设置（`prefs/team_role.json`），无账号体系 */
export const prefs = {
  teamRoleGet: () =>
    invoke<{ ok: boolean; pref: TeamRolePref; roles: TeamRoleOption[]; path: string }>("team_role_get"),
  teamRoleSet: (role: string) =>
    invoke<{ ok: boolean; pref: TeamRolePref; roles: TeamRoleOption[]; path: string }>("team_role_set", { role }),
};
