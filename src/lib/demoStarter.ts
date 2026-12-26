/**
 * NF-12 新手三分钟样片（PRD 7.4，最小可用版）：内置一个可一键跑通的迷你案例（1 集 3 镜）。
 * 纯本地种子数据，不调外部模型、不新增依赖、不覆盖既有项目。
 */

/** 载入结果里「下一步」的四个步骤（点一下直接跳到对应工作区） */
export interface DemoNextStep {
  step: string;
  label: string;
  hint: string;
}

export interface DemoSeedResult {
  format?: string;
  version?: number;
  ok: boolean;
  project_id: string;
  episode_id: string;
  title: string;
  shot_ids?: string[];
  script_version_id?: string;
  character_ids?: string[];
  location_id?: string;
  stats?: { episodes: number; shots: number; characters: number; locations: number };
  axis_saved?: boolean;
  next_steps?: DemoNextStep[];
}

export interface DemoInfo {
  ok: boolean;
  format?: string;
  version?: number;
  title: string;
  logline: string;
  episodes: number;
  shots: number;
  characters: number;
  locations: number;
  script_preview: string;
}

/** 固定四步跟点：写剧本 → 定人物 → 拆镜头 → 出片（与后端 next_steps 同文案） */
export const DEMO_STEPS: DemoNextStep[] = [
  { step: "writing", label: "写剧本", hint: "去「剧本创作」看这集正文，改两句再定稿" },
  { step: "casting", label: "定人物", hint: "去「角色与场景」给两个角色配图" },
  { step: "storyboard", label: "拆镜头", hint: "去「分镜制作」看 3 个镜头，调一调再生成" },
  { step: "compose", label: "出片", hint: "去「合成出片」把 3 个镜头合成成片" },
];

/** 载入结果 → 一行话：例：三分钟样片：雨夜便利店 · 1 集 3 镜（已建 2 角色） */
export function seedSummary(r?: DemoSeedResult | null): string {
  if (!r || !r.ok) return "";
  const s = r.stats;
  const parts: string[] = [];
  if (s) {
    parts.push(`${Number(s.episodes ?? 0)} 集 ${Number(s.shots ?? 0)} 镜`);
    if (Number(s.characters ?? 0) > 0) parts.push(`${Number(s.characters ?? 0)} 角色`);
    if (Number(s.locations ?? 0) > 0) parts.push(`${Number(s.locations ?? 0)} 场景`);
  }
  return [r.title, parts.join(" · ")].filter(Boolean).join(" · ");
}

/** 样片入口一句话：给按钮 / 空态用 */
export function demoInfoLine(info?: DemoInfo | null): string {
  if (!info) return "内置 1 集 3 镜迷你案例，载入后跟着点就能走完写剧本 → 定人物 → 拆镜头 → 出片";
  const parts: string[] = [];
  if (info.episodes) parts.push(`${info.episodes} 集`);
  if (info.shots) parts.push(`${info.shots} 镜`);
  if (info.characters) parts.push(`${info.characters} 角色`);
  return `${info.title}${parts.length ? ` · ${parts.join(" · ")}` : ""}`;
}

/** 跳「下一步」用的工作区 key（与 FlowStepKey 一致；未知步骤回落 writing） */
export function nextStepWorkspace(step: string): string {
  const k = String(step ?? "").trim();
  const legal = ["writing", "casting", "storyboard", "shoot", "compose"];
  return legal.includes(k) ? k : "writing";
}

/** 载入成功后的提示文案（含是否带了字幕轴） */
export function seedToastText(r?: DemoSeedResult | null): string {
  if (!r || !r.ok) return "";
  const base = `已载入示例项目「${r.title}」：1 集 3 镜，跟着流程条走就能跑完`;
  return r.axis_saved ? `${base}（字幕轴已备好，可直接去合成出片）` : base;
}
