/**
 * G-18 局部重绘 / 姿态锁：前端纯函数口径（不依赖 DOM / Tauri，便于单测）。
 * 与后端 `imgedit.rs` 同口径：
 * - 选区是相对原图宽高的 0..1 比例，越界收进 0..1，宽高至少 2% × 2%；
 * - 局部重绘：必须框选 + 指令必填；姿态锁：必须选姿态参考图（指令可留空）；
 * - 指令上限 300 字（输入框 maxLength 与此一致）。
 */
import type { ShotEditRect, ShotPoseRefGroup, ShotPoseRefItem } from "./api";

export const MIN_EDIT_FRAC = 0.02;
export const MAX_EDIT_INSTRUCTION = 300;

export const MSG_TINY_RECT =
  "框选区域太小：请在画面上拖出一块更大的选区（至少占画面 2% × 2%）";
export const MSG_NO_RECT = "请先在画面上拖出要改的区域（局部重绘必须框选）";
export const MSG_NO_INSTRUCTION =
  "请先写清楚选区里要改什么（例如：把外套换成黑色皮夹克、把右手放下）";
export const MSG_NO_POSE = "用参考图锁姿态必须先选一张姿态参考图";
export const MSG_NOT_DESKTOP = "浏览器预览模式无法调用出图通道，请在桌面版操作";

/** 选区比例保留 4 位小数（与后端 validate_rect 同精度） */
export const round4 = (v: number) => Math.round(v * 10000) / 10000;

const clamp01 = (v: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);

/** 指针坐标 → 画面内 0..1 比例（画面框退化时给 0,0） */
export function normPoint(
  clientX: number,
  clientY: number,
  box: { left: number; top: number; width: number; height: number },
): { x: number; y: number } {
  if (!(box.width > 0) || !(box.height > 0)) return { x: 0, y: 0 };
  return {
    x: clamp01((clientX - box.left) / box.width),
    y: clamp01((clientY - box.top) / box.height),
  };
}

export type DragResult = { ok: true; rect: ShotEditRect } | { ok: false; err: string };

/** 拖拽起止点（任意方向）→ 左上角 + 正宽高选区；太小 / 退化给中文原因 */
export function rectFromDrag(
  a: { x: number; y: number },
  b: { x: number; y: number },
): DragResult {
  const ax = clamp01(a.x);
  const ay = clamp01(a.y);
  const bx = clamp01(b.x);
  const by = clamp01(b.y);
  const x = Math.min(ax, bx);
  const y = Math.min(ay, by);
  const w = Math.min(1 - x, Math.abs(bx - ax));
  const h = Math.min(1 - y, Math.abs(by - ay));
  if (w < MIN_EDIT_FRAC || h < MIN_EDIT_FRAC) return { ok: false, err: MSG_TINY_RECT };
  return { ok: true, rect: { x: round4(x), y: round4(y), w: round4(w), h: round4(h) } };
}

/** 提交前本地闸门：返回空串=可提交；否则中文原因（与后端报错同口径） */
export function editGate(
  mode: "inpaint" | "pose",
  rect: ShotEditRect | null,
  instruction: string,
  poseRef: string,
  desktop = true,
): string {
  if (!desktop) return MSG_NOT_DESKTOP;
  if (mode === "inpaint") {
    if (!rect) return MSG_NO_RECT;
    if (rect.w < MIN_EDIT_FRAC || rect.h < MIN_EDIT_FRAC) return MSG_TINY_RECT;
    if (!instruction.trim()) return MSG_NO_INSTRUCTION;
    return "";
  }
  if (!poseRef.trim()) return MSG_NO_POSE;
  return "";
}

/** 选区百分比文案（界面回显用） */
export function rectLabel(rect: ShotEditRect): string {
  return `选区：左 ${(rect.x * 100).toFixed(1)}% · 上 ${(rect.y * 100).toFixed(1)}% · 宽 ${(
    rect.w * 100
  ).toFixed(1)}% · 高 ${(rect.h * 100).toFixed(1)}%`;
}

/* ------------------------------------------------------------------ *
 * G-18 姿态参考选择器（本镜候选 / 角色定妆图 / 外部姿态图）
 * ------------------------------------------------------------------ */

export const POSE_GROUP_ORDER: ShotPoseRefGroup[] = ["shot", "sheet", "external"];

export interface PoseRefGroupDef {
  key: ShotPoseRefGroup;
  /** 完整组名（无障碍 / 标题用） */
  label: string;
  /** 分段标签短名（220px 窄列内） */
  short: string;
  /** 该组为空时的引导文案 */
  empty: string;
}

export const POSE_GROUP_DEFS: PoseRefGroupDef[] = [
  {
    key: "shot",
    label: "本镜候选",
    short: "候选",
    empty: "本镜还没有候选图：先出图后才有候选可选",
  },
  {
    key: "sheet",
    label: "角色定妆图",
    short: "定妆",
    empty: "还没有角色定妆图：先到「角色与场景」给角色出定妆三视图或上传参考图",
  },
  {
    key: "external",
    label: "外部姿态图",
    short: "外部",
    empty: "还没有导入外部姿态图：点下面的「选取外部图片…」从电脑里选一张",
  },
];

export interface PoseRefGroup extends PoseRefGroupDef {
  items: ShotPoseRefItem[];
}

/** 把后端返回的姿态参考项按固定组序（候选 → 定妆 → 外部）分组；空组保留（给空态引导），脏项剔除 */
export function groupPoseRefs(items: ShotPoseRefItem[] | null | undefined): PoseRefGroup[] {
  const list = Array.isArray(items) ? items : [];
  return POSE_GROUP_DEFS.map((def) => ({
    ...def,
    items: list.filter((it) => it && it.group === def.key && !!String(it.path ?? "").trim()),
  }));
}

/** 缩略图下的短标签：定妆图保留「角色 · 视角」；候选标当前/已采用；外部图去掉入库前缀与时间戳 */
export function poseRefTileLabel(it: ShotPoseRefItem): string {
  const label = String(it.label ?? "").trim();
  const path = String(it.path ?? "").trim();
  if (it.group === "sheet") return label || path;
  const name = path.split(/[\\/]/).pop() ?? path;
  if (it.kind === "current") return `当前 · ${name}`;
  if (it.group === "external") {
    const short = name
      .replace(/^pose_/, "")
      .replace(/_\d{8}_\d{6}(?:_\d+)?\.[a-z0-9]+$/i, "")
      .replace(/\.[a-z0-9]+$/i, "")
      .trim();
    return short || name;
  }
  return `${it.adopted ? "已采用" : "候选"} · ${name}`;
}

/** 打开选择器时默认落在哪一组：已选中的项所在组优先，否则第一个有图的组，最后兜底「候选」 */
export function poseRefDefaultGroup(
  groups: { key: ShotPoseRefGroup; items: ShotPoseRefItem[] }[] | null | undefined,
  poseRef: string,
  originPath = "",
): ShotPoseRefGroup {
  const list = Array.isArray(groups) ? groups : [];
  const picked = String(poseRef ?? "").trim();
  const origin = String(originPath ?? "").trim();
  if (picked || origin) {
    const hit = list.find((g) => g.items.some((it) => it.path === picked || (!!origin && it.path === origin)));
    if (hit) return hit.key;
  }
  const nonEmpty = list.find((g) => g.items.length > 0);
  return nonEmpty?.key ?? "shot";
}
