import { api } from "../../lib/api";
import { contentHash } from "../../lib/hash";
import { planShotRebuild } from "../../lib/shotRebuild";
import { llmShotsToRows, splitScriptToShots } from "../../lib/shots";
import { confirmAction, notify, toast } from "../../components/ui";
import { buildHealthItems, healthItemText, healthSummaryText } from "../../lib/health/report";
import { healthGateSentence } from "../../lib/health/tokens";
import type { UseShotAssetsDeps } from "./useShotAssetsTypes";
import { bindShotCharacterIds, buildCharacterIndex, parseCharacterIds } from "../../lib/characterBinding";
import { bindPropIds, bindSceneId, buildNameIndex } from "../../lib/assetBinding";
import type { PreviewShot } from "../../lib/shots";
import type { Character, Shot } from "../../lib/api";

/** split 段：从 useShotAssets 拆出，逻辑原样搬运 */
export function useShotAssetsSplit(deps: UseShotAssetsDeps) {
  const {
    episode,
    project,
    shots,
    preview,
    chars,
    splitBusy,
    load,
    setBusy,
    setImgErr,
    setOrphans,
    setPreview,
    setPreviewSrc,
    setSplitBusy,
    setSplitNote
  } = deps;

/**
   * 拆镜头前的体检（B2-03）：门禁真源仍是 episode_asset_readiness + 本集镜头 + 正文指纹，
   * 归并交给 lib/health/report 的 buildHealthItems，保证与界面上的体检条是同一份清单。
   * 取不到门禁数据时按「没有该项」处理，不猜、不阻断（拆镜本身不因取数失败被卡死）。
   */
  async function healthBeforeSplit() {
    let gate: any = null;
    try {
      gate = await api.episodeAssetReadiness(String((episode as any)?.id ?? ""));
    } catch {
      gate = null;
    }
    return buildHealthItems({
      gate,
      shots: (shots as any[]) ?? [],
      scriptHash: String((episode as any)?.script_hash ?? "").trim() || null,
    });
  }

async function buildPreview() {
  if (!episode || !project || splitBusy) return;
  const text = String(episode.script ?? "");
  if (!text.trim()) {
    await notify("本集还没有剧本正文，先去「剧本」生成或粘贴正文。");
    return;
  }
  // B2-03 门禁前移：拆之前先把「本集缺什么」摆清楚。
  // 只用一份口径：buildHealthItems（与分镜页体检条/资产页/合成页同一份），不再各写各的文案。
  const preItems = await healthBeforeSplit();
  if (preItems.length > 0) {
    const summary = healthSummaryText(preItems);
    const lines = preItems.slice(0, 6).map((it) => `· ${healthItemText(it)}`);
    if (preItems.length > 6) lines.push(`· …另有 ${preItems.length - 6} 项，见分镜页体检条`);
    const ok = await confirmAction({
      title: "拆镜头前先看本集体检",
      desc: `${healthGateSentence(summary)}\n\n${lines.join("\n")}`,
      confirmText: "仍然拆镜头",
      cancelText: "先去修",
    });
    if (!ok) return;
  }
  setImgErr("");
  setSplitBusy(true);
  // 首字节到首镜之间可能干等几十秒，用秒级心跳让界面看起来在动。
  const ph = { first: 0, n: 0 };
  const t0 = Date.now();
  setSplitNote("等待首字节…已等 0s");
  const tick = window.setInterval(() => {
    const el = Math.round((Date.now() - t0) / 1000);
    if (ph.n > 0) setSplitNote(`已收到 ${ph.n} 镜…（已等 ${el}s）`);
    else if (ph.first > 0) setSplitNote(`已连通（${ph.first}ms），已等 ${el}s，逐镜生成中…`);
    else setSplitNote(`等待首字节…已等 ${el}s`);
  }, 1000);
  try {
    let known = new Set<string>();
    let charDesc = "";
    try {
      const chars = await api.list<Character>("character", "project_id", project.id);
      known = new Set(chars.map((c) => String(c.name ?? "")).filter(Boolean));
      charDesc = chars
        .map((c) => {
          const anchor = String(c.sheet_prompt ?? "").trim();
          const base = [String(c.name ?? ""), String(c.role ?? ""), String(c.identity ?? ""), String(c.appearance ?? ""), String(c.personality ?? "")]
            .map((x) => x.trim())
            .join("｜");
          return anchor ? `${base}｜提示词：${anchor}` : base;
        })
        .filter((s) => s.replace(/｜/g, "").trim())
        .join("\n");
    } catch {
      known = new Set<string>();
    }

    // 道具与场景名单：一并喂给模型，让它只能从名单里选（避免编造资产名）
    let propDesc = "";
    let locDesc = "";
    try {
      const [propRows, locRows] = await Promise.all([
        api.assetList<{ id: string; name?: string }>("prop", project.id).catch(() => []),
        api.assetList<{ id: string; name?: string }>("location", project.id).catch(() => []),
      ]);
      propDesc = propRows.map((x) => String(x.name ?? "").trim()).filter(Boolean).join("\n");
      locDesc = locRows.map((x) => String(x.name ?? "").trim()).filter(Boolean).join("\n");
    } catch {
      propDesc = "";
      locDesc = "";
    }

    // 模型拆镜：每镜带出图与生视频两段详细提示词；失败才回落本地规则。
    let rows: PreviewShot[] = [];
    let source = "";
    try {
      const r = await api.generate("shot", {
        project_title: String(project.title ?? "未命名项目"),
        genre: String(project.genre ?? ""),
        platform: String(project.platform ?? ""),
        brief: String(project.logline ?? ""),
        topic: String(project.topic ?? ""),
        setting: String(project.world ?? ""),
        ep_index: Number(episode.index_no ?? 1),
        episode_title: String(episode.title ?? ""),
        script: text,
        style: String(project.style_prompt ?? ""),
        characters: charDesc,
        props: propDesc,
        locations: locDesc,
      }, undefined, (ev) => {
        // 流式回吐：first_byte 报延迟，shot 报已收到的镜数，done 收尾。
        const t = String((ev as { type?: string }).type ?? "");
        if (t === "first_byte") {
          ph.first = Number((ev as { ms?: number }).ms ?? 0);
          setSplitNote(`已连通（${ph.first}ms），逐镜生成中…`);
        } else if (t === "shot") {
          ph.n = Number((ev as { n?: number }).n ?? 0);
          setSplitNote(`已收到 ${ph.n} 镜…`);
        } else if (t === "done") setSplitNote("整理中…");
      });
      rows = llmShotsToRows(r.shots ?? [], String(project.style_prompt ?? ""));
      if (rows.length > 0) source = `模型拆镜 · ${r.provider || r.model || "已配置通道"}`;
    } catch (e) {
      setImgErr(`模型拆镜失败：${e instanceof Error ? e.message : String(e)}，已回落本地规则`);
    }
    if (rows.length === 0) {
      rows = splitScriptToShots(text, String(project.style_prompt ?? ""), known);
      source = rows.length > 0 ? "本地规则兜底（提示词较粗，建议改用模型拆镜）" : "";
    }
    if (rows.length === 0) {
      await notify("模型与本地规则都没拆出镜头，请检查正文格式或模型配置。");
      return;
    }
    setPreviewSrc(source);
    setPreview(rows);
  } finally {
    window.clearInterval(tick);
    setSplitBusy(false);
    setSplitNote("");
  }
}

async function applyPreview(opts?: { discard?: boolean }) {
  if (!episode || !preview) return;
  const discard = opts?.discard === true;
  const curHash2 = String(episode.script_hash ?? "").trim() || contentHash(String(episode.script ?? ""));
  const plan = planShotRebuild(episode.id, shots, preview, curHash2, discard, new Date().toISOString());

  if (plan.softDeleteCount > 0) {
    const msg = discard
      ? `将重建 ${preview.length} 个镜头，并丢弃 ${plan.withAssets} 个已有出图/配音的产物（文件仍在磁盘，但不再挂到镜头上）。继续？`
      : plan.withAssets > 0
        ? `将重建 ${preview.length} 个镜头，其中 ${plan.withAssets} 个已有出图/配音，默认保留其产物（按镜头序号迁移）。继续？`
        : `当前已有 ${plan.softDeleteCount} 个镜头，写入会全部软删后重建 ${preview.length} 个。继续？`;
    const ok = await confirmAction({
      title: "重建镜头？",
      desc: msg.replace(/继续？\s*$/, "").trim(),
      confirmText: "重建",
      danger: discard,
    });
    if (!ok) return;
  }

  setBusy(true);
  try {
    // 1) 旧镜头软删（不物理删）
    for (const d of plan.softDelete) {
      const row = shots.find((x) => String(x.id) === d.id);
      if (!row) continue;
      await api.upsert<Shot>("shot", { ...row, deleted_at: d.deleted_at } as Partial<Shot>);
    }
    // 2) 写新镜头（含迁移来的产物、正文指纹，以及按角色名匹配出的 character_ids）
    //    匹配规则与「历史镜头回填」共用 lib/characterBinding，保证两处结果一致。
    const charIndex = buildCharacterIndex(chars);
    // 道具与场景同样按名字绑定：模型只负责指认名字，id 映射在前端完成
    const [propRows, locRows] = await Promise.all([
      api.assetList<{ id: string; name?: string }>("prop", project.id).catch(() => []),
      api.assetList<{ id: string; name?: string }>("location", project.id).catch(() => []),
    ]);
    const propIndex = buildNameIndex(propRows);
    const sceneIndex = buildNameIndex(locRows);
    let boundShots = 0;
    let boundProps = 0;
    let boundScenes = 0;
    for (const row of plan.inserts) {
      const ids = bindShotCharacterIds(row, charIndex);
      if (parseCharacterIds(ids).length > 0) boundShots += 1;
      const propIds = bindPropIds(row, propIndex);
      if (parseCharacterIds(propIds).length > 0) boundProps += 1;
      const sceneId = bindSceneId(row, sceneIndex);
      if (sceneId) boundScenes += 1;
      await api.upsert<Shot>("shot", {
        ...row,
        character_ids: ids,
        prop_ids: propIds,
        scene_id: sceneId || String((row as { scene_id?: string }).scene_id ?? ""),
      } as Partial<Shot>);
    }
    if (propIndex.length > 0 || sceneIndex.length > 0) {
      setSplitNote(
        `自动绑定：角色 ${boundShots} 镜 · 场景 ${boundScenes} 镜 · 道具 ${boundProps} 镜`,
      );
    }
    if (charIndex.length > 0 && boundShots === 0) {
      setImgErr(
        "拆镜已写入，但没有一个镜头匹配到本项目的角色名（分镜文本里用的可能是别称/职业名）。请到角色页核对名字，或用镜头编辑把出场角色名写进描述。",
      );
    }
    // 台账：拆镜改写了镜头文本，先记一条（第一镜 description），可回滚
    try {
      const firstNew = plan.inserts[0];
      if (firstNew && String(firstNew.description ?? "").trim()) {
        const oldFirst = shots.find((x) => Number(x.index_no) === Number(firstNew.index_no));
        const oldText = String(oldFirst?.description ?? "");
        const newText = String(firstNew.description ?? "");
        if (oldText !== newText) {
          await api.wcRecord({
            resourceType: "shot",
            resourceId: String(oldFirst?.id ?? episode.id),
            field: "description",
            changeType: "ai_shots",
            summary: `AI 拆镜重建 ${plan.inserts.length} 镜（第${firstNew.index_no}镜文本）`,
            oldText,
            newText,
            baseVersion: curHash2,
            resourcePath: `episode/${episode.id}/shots`,
          });
        }
      }
    } catch {
      /* 台账失败不影响重建 */
    }
    setOrphans(plan.unmounted);
    setImgErr(
      plan.kept.length > 0 || plan.unmounted.length > 0
        ? `重建完成：软删 ${plan.softDeleteCount} 个旧镜头，保留 ${plan.kept.length} 个产物挂到新镜头${plan.unmounted.length ? `；${plan.unmounted.length} 个旧产物未能对齐，列在下方「未挂载产物」` : ""}`
        : "",
    );
    setPreview(null);
    await load();
  } finally {
    setBusy(false);
  }
}

  return { buildPreview, applyPreview };
}
