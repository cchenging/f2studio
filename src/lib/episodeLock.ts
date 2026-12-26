/**
 * 剧本定稿锁 + 造型定锚输入拼装（纯逻辑，无 IO、无副作用）。
 *
 * 为什么要有锁：正文一旦定稿，下游（造型定锚 / 参考图 / 定妆 / 分镜 / 出图）全部按它走。
 * 再让流水线或「生成正文」按钮覆盖它，等于悄悄把下游产物变成孤儿。所以：
 * - 定稿 = `status: "locked"` + `script_hash` 冻结成 `contentHash(script)`（与拆镜写入的
 *   `shot.source_script_hash` 同口径，后续「正文是否变过」直接比这个指纹）；
 * - 解锁 = 写回 `status: "scripted"`，**保留 script_hash**（审计/回溯需要知道冻结过哪一版）；
 * - 流水线遇到已定稿的集：outline/script 一律跳过，不覆盖。
 *
 * 单独成文件是为了能脱离 React/Tauri 直接单测（scripts/tests/episode_lock.test.mjs）。
 */
import type { Character, Episode } from "./api";
import { contentHash } from "./hash";

/** 已定稿状态值（后端 episode.status 是自由文本，这里用约定的字面量） */
export const LOCKED_STATUS = "locked";
/** 解锁后回到的状态值：有正文即 scripted（与 saveEpisode 的既有约定一致） */
export const SCRIPTED_STATUS = "scripted";

/** 流水线里遇到已定稿集时的统一说法（契约文案，界面与结果明细共用） */
export const LOCKED_SKIP_DETAIL = "已定稿，跳过";

type EpisodeLike = Pick<Episode, "status" | "script"> & Partial<Pick<Episode, "id" | "index_no" | "script_hash">>;

/** 这一集是否已定稿锁定 */
export function isLocked(ep: EpisodeLike | null | undefined): boolean {
  return String(ep?.status ?? "").trim() === LOCKED_STATUS;
}

/** 正文是否够格定稿：去掉所有空白后非空（只有换行/空格不算定稿） */
export function canLock(ep: EpisodeLike | null | undefined): boolean {
  return String(ep?.script ?? "").replace(/\s/g, "").length > 0;
}

/** 冻结用的正文指纹：与保存正文、拆镜完全同一口径（contentHash 内部已做 CRLF→LF + trim） */
export function freezeScriptHash(script: string): string {
  return contentHash(script);
}

/**
 * 定稿要写回库里的补丁：status 锁死 + script_hash 冻结成当前正文指纹。
 * 调用方用 `api.upsert("episode", { ...episode, ...lockPatch(episode) })`。
 */
export function lockPatch(ep: EpisodeLike): Partial<Episode> {
  return {
    status: LOCKED_STATUS,
    script_hash: freezeScriptHash(String(ep.script ?? "")),
  };
}

/**
 * 解锁补丁：状态回到 scripted；**不动 script_hash**（保留冻结过的那一版指纹）。
 * 只返回 status，是为了让调用方 `{...episode, ...unlockPatch(ep)}` 时其余字段原样保留。
 */
export function unlockPatch(_ep?: EpisodeLike): Partial<Episode> {
  return { status: SCRIPTED_STATUS };
}

/** 从一批集里挑出已定稿的（造型定锚只看这些），按集号升序，保证提示词顺序稳定 */
export function lockedEpisodes(eps: Episode[]): Episode[] {
  return eps
    .filter((e) => isLocked(e) && canLock(e))
    .slice()
    .sort((a, b) => Number(a.index_no) - Number(b.index_no));
}

/**
 * 造型定锚的 `characters` 输入：每行「姓名｜角色｜身份｜性格｜目标」。
 * 只放非空字段（分隔符不堆叠），姓名缺失的角色直接跳过（下游按 name 回写，没名字无从匹配）。
 * 与拆镜阶段 pipeline.ts 里的 charDesc 同构，模型不用学第二种格式。
 */
export function buildCostumeCharacters(chars: Character[]): string {
  return chars
    .filter((c) => String(c.name ?? "").trim().length > 0)
    .map((c) =>
      [
        String(c.name ?? ""),
        String(c.role ?? ""),
        String(c.identity ?? ""),
        String(c.personality ?? ""),
        String(c.goal ?? ""),
      ]
        .map((x) => x.trim())
        .filter(Boolean)
        .join("｜"),
    )
    .filter((line) => line.length > 0)
    .join("\n");
}

/**
 * 造型定锚的 `scripts` 输入：所有已定稿正文按集号拼接，
 * 分隔符固定 `\n\n--- 第N集 ---\n\n`（模型能靠它区分集，人也能扫读）。
 * 传进来的顺序不敏感：内部会按 index_no 排序后再拼。
 */
export function joinLockedScripts(eps: Episode[]): string {
  return lockedEpisodes(eps)
    .map((e) => {
      const no = Number(e.index_no);
      const label = Number.isFinite(no) ? `第${no}集` : String(e.title ?? "未编号集");
      return `--- ${label} ---\n\n${String(e.script ?? "").trim()}`;
    })
    .join("\n\n");
}

/** 已定稿集在流水线里的跳过说明（带集号，便于在结果列表里定位） */
export function lockedSkipDetail(ep: EpisodeLike): string {
  const no = Number(ep.index_no);
  const where = Number.isFinite(no) ? `第${no}集` : "本集";
  return `${LOCKED_SKIP_DETAIL}（${where}正文已锁定，改动请先到剧本页解锁）`;
}
