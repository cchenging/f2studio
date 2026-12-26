/**
 * 技能包页 · 常量与纯函数：阶段说明、真实注入点、流程顺序、当前阶段推导、路径拼接。
 */
import type { Episode, Project } from "../../lib/api";

/** 阶段文件序号，例如 10-asset.md → 10 */
export function fileNo(file: string): string {
  const m = /^(\d{2})-/.exec(file);
  return m ? m[1] : "--";
}

/**
 * 阶段键的一句话说明：技能包页的**主信息**（技能名 + 一句话），
 * 路径只作次级信息。文案与 src-tauri/resources/skills/NN-*.md 的一级标题对得上。
 */
export const STAGE_NOTE: Record<string, string> = {
  topic: "选题 · 核心矛盾引擎与三选一方案",
  setting: "设定 · 世界观 / 人物 / 道具 / 场景",
  plan: "分集规划 · 整季骨架与自动建集",
  outline: "单集大纲 · 8-14 个节拍",
  script: "剧本正文 · 单集 800-1200 字",
  shot: "分镜 · 镜头表与出图 / 生视频提示词",
  image: "出图提示词方法论",
  video: "视频提示词方法论",
  review: "审查 · 自查清单",
  asset: "角色资产设定板",
  costume: "造型 · 提示词（跨镜不换脸）",
  crew_intent: "意图解析 · 一句话映射到动作目录",
};

/**
 * 各阶段的**真实注入点**（口径已更新，不再是单一入口）：
 *   - 绝大多数阶段：`src-tauri/src/llm.rs` 的 scene_system → `skills::stage_text(scene)`，
 *     进该阶段模型的 system 提示（通用铁律 + 本阶段方法）；
 *   - 剧组窗口：`scene = crew_intent` 走同一个 scene_system，注入 `11-crew.md` 角色规范；
 *   - 出图 / 生视频：由 `prompt_build::build()` 调 `skills::stage_text("image"/"video")`，
 *     在结果里以 `prompt_method` 返回、并在 `meta.skill_stage` 标明（主段七段与字数硬指标不变）。
 * 也就是说 12 个阶段都已有真实注入点，页面不许再出现「后端未提供该阶段调用」这类过期说法。
 */
export const INJECT_PATH: Record<string, string> = {
  crew_intent:
    "注入点：llm.rs scene_system（scene=crew_intent）→ skills::stage_text(\"crew_intent\")，剧组窗口的意图解析按这份角色规范干活",
  image:
    "注入点：prompt_build::build() → skills::stage_text(\"image\")，以 prompt_method 随组装结果返回（meta.skill_stage=image），主段七段与字数硬指标不变",
  video:
    "注入点：prompt_build::build() → skills::stage_text(\"video\")，以 prompt_method 随组装结果返回（meta.skill_stage=video），主段结构不变",
};

/** 某阶段的实际注入点说明（未单列的阶段走 llm.rs 默认注入） */
export function injectNote(stage: string): string {
  return (
    INJECT_PATH[stage] ??
    "注入点：llm.rs scene_system → skills::stage_text(scene)，进该阶段模型的 system 提示（通用铁律 + 本阶段方法）"
  );
}

/** 线性流程顺序，与 src/lib/pipeline.ts 的 PIPELINE_STEPS 一致；当前阶段 = 第一个还没做完的 */
export const FLOW: string[] = ["topic", "setting", "plan", "outline", "script", "shot", "review"];

/**
 * 从**真实项目字段**推导「当前阶段」：线性流程里第一个还没做完的步骤。
 * 依据字段：project.topic / project.world / episodes.length / episode.outline / episode.script
 * （全部来自 src/lib/api.ts 的 Project 与 Episode 接口，不新增任何后端字段）。
 * 推导不出来时退回流程起点，并在页面上把「依据」写出来，不让用户猜。
 */
export function deriveStage(p: Project | null, eps: Episode[], ep: Episode | null): { stage: string; why: string } {
  if (!p) return { stage: "topic", why: "还没打开项目，按流程起点显示" };
  if (!String(p.topic ?? "").trim()) return { stage: "topic", why: "选题还没定" };
  if (!String(p.world ?? "").trim()) return { stage: "setting", why: "选题已定，设定还没生成" };
  if (eps.length === 0) return { stage: "plan", why: "设定已就位，还没建集" };
  const target = ep ?? eps[0];
  const who = target?.title || "当前集";
  if (!String(target?.outline ?? "").trim()) return { stage: "outline", why: `${who}还没有大纲` };
  if (!String(target?.script ?? "").trim()) return { stage: "script", why: `${who}还没有正文` };
  return { stage: "shot", why: "正文已就位，进入分镜" };
}

/** 目录 + 文件名拼成可复制的绝对路径（技能包在 Windows 上，用反斜杠） */
export function joinPath(dir: string, file: string): string {
  if (!dir) return file;
  return `${dir.replace(/[\\/]+$/, "")}\\${file}`;
}