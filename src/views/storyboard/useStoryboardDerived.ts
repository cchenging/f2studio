/**
 * 分镜页 · 派生层（P3 拆分：只做代码移动）
 *
 * 提示词体检、门禁口径、体检条分段、音色推断与行内小工具，全部为派生值，不含 JSX。
 */
import { useMemo } from "react";
import type { Shot } from "../../lib/api";
import { TASK_ACTIVE } from "../../components/storyboard/taskMeta";
import { parseCharacterIds } from "../../lib/characterBinding";
import { anchorsInShot, checkShotImage, checkShotVideo } from "../../lib/promptcheck";
import { videoPendingCount } from "../../lib/videoGate";
import { buildHealthItems } from "../../lib/health/report";
import { healthNodeText } from "../../lib/health/tokens";
import { missingName, type HealthState } from "./shared";
import type { StoryboardState } from "./useStoryboardState";

export function useStoryboardDerived({
  episode,
  shots,
  chars,
  gate,
  health,
  editing,
  drawerShotId,
  taskRows,
  submitted,
}: Pick<
  StoryboardState,
  "episode" | "shots" | "chars" | "gate" | "health" | "editing" | "drawerShotId"
> & {
  taskRows: { status?: string | null }[];
  submitted: Record<string, unknown>;
}) {
  /** 提示词体检：出图查提示词原句与字数，生视频查字数与纯净度。口径见 lib/promptcheck.ts */
  const audits = useMemo(() => {
    return shots.map((s) => {
      const onStageText = `${String(s.description ?? "")} ${String(s.dialogue ?? "")}`;
      const refs = anchorsInShot(onStageText, chars);
      const img = checkShotImage(String(s.prompt ?? ""), refs);
      const vid = checkShotVideo(String(s.video_prompt ?? ""));
      // 出场了、但角色本身还没提示词：这不是提示词写错，是设定板还没做，要单独点出来，否则体检会假通过。
      const bare = chars
        .filter((c) => String(c.name ?? "") && onStageText.includes(String(c.name ?? "")))
        .filter((c) => !String(c.sheet_prompt ?? "").trim())
        .map((c) => `出场角色无提示词·${String(c.name)}`);
      const issues = [...bare, ...img.issues, ...vid.issues.map((x) => `视频·${x}`)];
      return { shot: s, refs, img, vid, issues, ok: issues.length === 0 };
    });
  }, [shots, chars]);

  const auditMap = useMemo(() => new Map(audits.map((a) => [a.shot.id, a])), [audits]);
  const auditBad = audits.filter((a) => !a.ok);
  const auditOk = audits.length - auditBad.length;
  /* ------------------------------------------------------------------ *
   * 任务面板：job 表是唯一真源（进度、失败原因、重试都在这里）
   * ------------------------------------------------------------------ */


  const totalSec = shots.reduce((n, s) => n + Number(s.duration_sec ?? 0), 0);
  /** 正文指纹与镜头记录的不一致 → 分镜可能已过期（旧数据没有 hash，不误报） */
  const curHash = String(episode?.script_hash ?? "").trim();
  const staleShots = curHash
    ? shots.filter((s) => String(s.source_script_hash ?? "").trim() !== curHash)
    : [];
  const stale = curHash.length > 0 && shots.length > 0 && staleShots.length > 0;
  /** 关联角色但该角色还没有参考图（casting_ref / ref_images 都空）→ 跨镜一致性无法保证 */
  const charsNoCasting = chars.filter(
    (c) => !String(c.casting_ref ?? "").trim() && !String(c.ref_images ?? "").trim(),
  );
  const shotsNoCasting = shots.filter((s) => {
    const ids = parseCharacterIds(s.character_ids);
    return ids.some((id) => charsNoCasting.some((c) => String(c.id) === id));
  }).length;
  /**
   * P6-1 门禁口径：`ready = 外观提示词非空 && 已采用参考图`。
   * 后端 `episode_asset_readiness` 是唯一真源；只有拿不到时才回退本地估算——
   * 本地只能看到 casting_ref / ref_images，看不到照片表的 adopted，判断会偏乐观。
   */
  const unreadyNames = gate
    ? gate.not_ready
    : charsNoCasting.map((c) => String(c.name ?? "")).filter(Boolean);
  const unreadyDetail = gate
    ? gate.characters
        .filter((c) => !c.ready)
        .map((c) => `${c.name || c.id}（缺 ${(c.missing ?? []).map(missingName).join("、") || "—"}）`)
    : charsNoCasting.map((c) => `${String(c.name ?? "")}（本地估算：没有参考图）`);
  const gateBlocked = gate ? gate.blocked : shotsNoCasting > 0;
  /** 本集没有绑定角色的镜头数：历史数据（character_ids 为空）时门禁无从判定，必须讲清楚 */
  const unboundCount = gate?.unbound_shots.length ?? 0;
  /** 预览弹窗用：当前集已有产物的镜头数（决定提示文案与「全部丢弃」入口） */
  const withAssetsCount = shots.filter(
    (s) => String(s.image_path ?? "").trim() || String(s.video_path ?? "").trim() || String(s.audio_path ?? "").trim(),
  ).length;
  const missingImg = shots.filter((s) => !s.image_path).length;
  const withImg = shots.length - missingImg;
  /** 抽屉当前镜与其 0-based 下标（找不到就是关着） */
  const drawerIdx = shots.findIndex((s) => String(s.id) === drawerShotId);
  const drawerShot = drawerIdx >= 0 ? shots[drawerIdx] : null;
  /** 可批量生视频的镜——还没有视频即计入（参考图来自角色与场景，本镜静帧不参与，见 lib/videoGate） */
  const videoPending = videoPendingCount(shots);
  /** 待配音 = 有台词但还没有 audio_path 的镜头 */
  const missingVoice = shots.filter((s) => String(s.dialogue ?? "").trim() && !s.audio_path).length;
  const voiced = shots.filter((s) => !!s.audio_path).length;
  /** 任务口径：本集活跃任务数（任务面板角标）与「已提交未回」的本地计数 */
  const activeTaskCount = taskRows.filter((r) => TASK_ACTIVE.has(String(r.status ?? ""))).length;
  const submittedCount = Object.keys(submitted).length;
  /* ------------------------------------------------------------------ *
   * T2-1 体检条：正文 / 提示词 / 定妆 / 合成
   * - 正文、合成：来自 episode_staleness_report（逐节点 fresh/stale/unknown）
   * - 提示词、定妆：报告里没有这两个节点，取自门禁真源 episode_asset_readiness
   *   （提示词=prompt_ready，定妆=casting_adopted，后者等价 casting_ref 或照片表 adopted=1）
   * - 任何取不到 / 指纹为 NULL 的情况一律 unknown，界面写「未知 · 需确认」，不写「正常」
   * ------------------------------------------------------------------ */
  
  const healthNode = (key: string) => health?.nodes.find((n) => n.key === key);
  const mergeHealth = (states: (string | undefined)[]): HealthState => {
    if (states.some((x) => x === "stale")) return "stale";
    if (states.length === 0) return "unknown";
    if (states.some((x) => !x || x === "unknown")) return "unknown";
    return "fresh";
  };
  const gateChars = gate?.characters ?? [];
  const castMissing = gateChars.filter((c) => c.casting_adopted !== true);
  const anchorMissing = gateChars.filter((c) => c.prompt_ready === false);

  const healthSegments = (): { key: string; label: string; state: HealthState; detail: string }[] => {
    const scriptN = healthNode("script");
    const shotsN = healthNode("shots");
    const composeN = healthNode("compose");
    const imagesN = healthNode("images");
    const videosN = healthNode("videos");

    const content: { state: HealthState; detail: string } = {
      state: mergeHealth([scriptN?.state, shotsN?.state]),
      detail: [
        scriptN ? `正文：${scriptN.detail}` : "正文：未取到过期报告（未知 · 需确认）",
        shotsN ? `分镜：${shotsN.detail}` : "",
      ]
        .filter(Boolean)
        .join("；"),
    };

    const anchor: { state: HealthState; detail: string } = !gate
      ? { state: "unknown", detail: "提示词：未取到门禁数据（未知 · 需确认），点「刷新」重试" }
      : gateChars.length === 0 || unboundCount >= shots.length
        ? { state: "unknown", detail: "提示词：未绑定角色，无从判定（先按角色名回填关联）" }
        : anchorMissing.length > 0
          ? {
              state: "stale",
              detail: `提示词：${anchorMissing.length}/${gateChars.length} 个角色缺提示词 —— ${anchorMissing
                .map((c) => c.name || c.id)
                .slice(0, 6)
                .join("、")}（提示词原句会逐字进提示词，缺了跨镜会漂）`,
            }
          : { state: "fresh", detail: `提示词：${gateChars.length} 个角色都有提示词` };

    const casting: { state: HealthState; detail: string } = !gate
      ? { state: "unknown", detail: "参考图：未取到门禁数据（未知 · 需确认），点「刷新」重试" }
      : gateChars.length === 0 || unboundCount >= shots.length
        ? { state: "unknown", detail: "参考图：未绑定角色，无从判定（先按角色名回填关联）" }
        : castMissing.length > 0
          ? {
              state: "stale",
              detail: `参考图：${castMissing.length}/${gateChars.length} 个角色未采用参考图 —— ${castMissing
                .map((c) => c.name || c.id)
                .slice(0, 6)
                .join("、")}（判定依据 casting_ref 或照片表 adopted=1，不看 ref_images）`,
            }
          : { state: "fresh", detail: `参考图：${gateChars.length} 个角色都已采用参考图` };

    const compose: { state: HealthState; detail: string } = {
      state: mergeHealth([composeN?.state]),
      detail: [
        composeN ? composeN.detail : "成片：未取到过期报告（未知 · 需确认）",
        imagesN && imagesN.state !== "fresh" ? `静帧：${imagesN.detail}` : "",
        videosN && videosN.state !== "fresh" ? `视频：${videosN.detail}` : "",
      ]
        .filter(Boolean)
        .join("；"),
    };

    return [
      { key: "content", label: "正文", ...content },
      { key: "anchor", label: "提示词", ...anchor },
      { key: "casting", label: "参考图", ...casting },
      { key: "compose", label: "合成", ...compose },
    ];
  };

  /** 节点结论文案的唯一来源（lib/health/tokens.ts），本文件不再自己拼字符串 */
  const healthStateText = (st: HealthState) => healthNodeText(st);

  /**
   * 本集统一体检清单（B2-03）：门禁真源 episode_asset_readiness + 本集镜头 + 正文指纹，
   * 交给 lib/health/report 归并成「6 词 + 对象 + 成因」的同一份清单。
   * 体检条展开区、资产页、合成页、进「拆镜头」前的门禁提示都读这一份，不再各写各的文案。
   */
  const healthItems = buildHealthItems({ gate, shots, scriptHash: curHash });
  /**
   * 这一镜该用谁的音色：按台词优先、画面描述其次，找出出场角色里第一个配了 voice 的。
   * 一场戏多人时只取第一个配了音色的，其余音色需后续做「一句一音色」再细分；
   * 都没配就返回空串，交给后端回落到 provider.model / 官方默认音色，不在前端硬编。
   */
  function voiceFor(s: Shot): string {
    const dialogue = String(s.dialogue ?? "");
    const onStage = `${String(s.description ?? "")} ${dialogue}`;
    const hit = chars.filter((c) => {
      const name = String(c.name ?? "").trim();
      return !!name && onStage.includes(name) && String(c.voice ?? "").trim().length > 0;
    });
    if (hit.length === 0) return "";
    // 说话的人优先：在台词里出现的那位音色最对
    const speaker = hit.find((c) => dialogue.includes(String(c.name ?? "").trim()));
    return String((speaker ?? hit[0]).voice ?? "").trim();
  }
  const editShot = editing?.id ? shots.find((x) => x.id === editing.id) : undefined;
  const no = (s: Shot) => String(Number(s.index_no)).padStart(2, "0");
  const overLong = (s: Shot) => Number(s.duration_sec) > 8;
  return {
    audits,
    auditMap,
    auditBad,
    auditOk,
    totalSec,
    curHash,
    staleShots,
    stale,
    gateChars,
    castMissing,
    anchorMissing,
    charsNoCasting,
    shotsNoCasting,
    unreadyNames,
    unreadyDetail,
    gateBlocked,
    unboundCount,
    withAssetsCount,
    missingImg,
    withImg,
    drawerIdx,
    drawerShot,
    videoPending,
    missingVoice,
    voiced,
    activeTaskCount,
    submittedCount,
    healthSegments,
    healthStateText,
    healthItems,
    voiceFor,
    editShot,
    no,
    overLong,
  };
}

export type StoryboardDerived = ReturnType<typeof useStoryboardDerived>;
