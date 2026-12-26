/**
 * 前端偏好统一台账（设置页 §6「存储看不懂 + 缺重置」）。
 *
 * 只管 `localStorage` 里的 `f2studio.*` 偏好：
 *   - **不碰**后端通道（provider_config 表）、不碰项目数据（db 文件）；
 *   - `f2studio.mockdb.v1` 是浏览器预览用的种子数据，不算偏好，故意不列进来；
 *   - 每个 key 都标了所属分组，设置页「恢复默认」按组执行，逐 key 返回结果，
 *     部分失败也如实回报（不吞错、不假装全部成功）。
 */

export type PrefGroup = "model" | "skills" | "ui";

export const GROUP_LABEL: Record<PrefGroup, string> = {
  model: "模型偏好",
  skills: "技能分配",
  ui: "界面偏好",
};

export interface PrefEntry {
  key: string;
  group: PrefGroup;
  /** 人话名，设置页与失败明细都用它 */
  label: string;
  /** 一句话说明这个 key 到底影响什么（重置确认卡上会显示） */
  note?: string;
}

/** 全部前端偏好 key（新增偏好时只改这一处） */
export const PREF_KEYS: PrefEntry[] = [
  // ---- 模型偏好 ----
  { key: "f2studio.tier", group: "model", label: "模型档位", note: "低/中/高三档默认选择，不涉及通道与 Key" },
  { key: "f2studio.workstationModels", group: "model", label: "岗位默认模型", note: "各工位记忆的模型选择" },
  // ---- 技能分配 ----
  {
    key: "f2studio.crew.skills",
    group: "skills",
    label: "角色技能分配",
    note: "各岗位角色启用/禁用的技能包，重置后回到推荐值",
  },
  // ---- 界面偏好 ----
  { key: "f2studio.crew.width", group: "ui", label: "剧组窗口宽度", note: "侧栏拖拽宽度" },
  { key: "f2studio.crew.auto", group: "ui", label: "全自动开关", note: "剧组派单是否自动往下跑" },
  { key: "f2studio.lastProjectId", group: "ui", label: "上次打开的项目", note: "只记 id，不动项目数据" },
  { key: "f2studio.assetFocus", group: "ui", label: "资产聚焦", note: "角色与场景页上次选中的角色" },
  { key: "f2studio.scriptFocus", group: "ui", label: "剧本聚焦", note: "项目设定页上次停留的位置" },
  { key: "f2studio.shootFocus", group: "ui", label: "分镜聚焦", note: "分镜制作页上次停留的位置" },
  { key: "f2studio.prepStep", group: "ui", label: "筹备步骤", note: "开拍前检查停在哪儿" },
  { key: "f2studio.startChecklist.dismissed", group: "ui", label: "检查清单已关闭", note: "重置后清单会重新出现" },
];

/** 单 key 重置结果 */
export interface ResetRow {
  key: string;
  label: string;
  ok: boolean;
  reason?: string;
}

export interface ResetResult {
  /** 全部成功才是 true；部分成功也会带 rows 明细 */
  ok: boolean;
  rows: ResetRow[];
}

function store(): Storage | null {
  try {
    const s = (globalThis as { localStorage?: Storage }).localStorage;
    return s ?? null;
  } catch {
    return null;
  }
}

function clearOne(entry: PrefEntry): ResetRow {
  const s = store();
  if (!s) return { key: entry.key, label: entry.label, ok: false, reason: "本地存储不可用（可能是隐私模式）" };
  try {
    s.removeItem(entry.key);
  } catch (e) {
    return { key: entry.key, label: entry.label, ok: false, reason: String((e as Error)?.message ?? e) };
  }
  // 回读校验：删了还在 = 没删掉，不能报成功
  let left: string | null = null;
  try {
    left = s.getItem(entry.key);
  } catch {
    left = null;
  }
  return left === null
    ? { key: entry.key, label: entry.label, ok: true }
    : { key: entry.key, label: entry.label, ok: false, reason: "删除后仍然读得到，可能被其他标签页写回" };
}

/** 按组恢复默认：只清该组的前端偏好 */
export function resetPrefs(group: PrefGroup): ResetResult {
  const rows = PREF_KEYS.filter((p) => p.group === group).map(clearOne);
  return { ok: rows.length > 0 && rows.every((r) => r.ok), rows };
}

/** 全量恢复默认：清掉全部前端偏好（依旧不碰后端数据） */
export function resetAllPrefs(): ResetResult {
  const rows = PREF_KEYS.map(clearOne);
  return { ok: rows.every((r) => r.ok), rows };
}

/** 供确认卡显示的影响面文案：明确「只清前端偏好」 */
export function resetScopeText(group?: PrefGroup): string {
  const n = group ? PREF_KEYS.filter((p) => p.group === group).length : PREF_KEYS.length;
  const what = group ? GROUP_LABEL[group] : "全部前端偏好";
  return `将清除 ${n} 项${what}（localStorage 里的 f2studio.*）。只清前端偏好，不动模型通道 Key，也不动项目数据。`;
}