import type { CastAuto, CastingImpact, CastingImpactShot } from "../../api";
import type { MockDb } from "../db";

export function mockShotFix(inputs: Record<string, unknown>) {
  const anchors = String(inputs.characters ?? "")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const i = l.indexOf("｜");
      const name = (i >= 0 ? l.slice(0, i) : "").trim();
      const anchor = (i >= 0 ? l.slice(i + 1) : "").replace(/^提示词：/, "").trim();
      return name && anchor ? `${name}，${anchor}` : "";
    })
    .filter(Boolean);
  const body =
    "，背对车窗站在夜雨的天桥上回头，右手拎着磨旧的保温箱，眉头压低直视镜头，背景是湿滑路面与车灯拖影，冷蓝主光加一道背后暖黄轮廓光，中景平视机位，电影感写实短剧画风，颗粒质感明显";
  let image = `${anchors.join("；")}${body}`;
  while (image.length < 115) image += "，雨丝在光里清晰可见";
  const video =
    "镜头由中景缓推向人物面部，人物从侧身回头到正脸直视镜头，衣角与发丝被夜风带起，雨水沿发梢滴落，眼神由警惕转为冷硬，呼吸在冷空气里凝成白雾";
  return { image_prompt: image, video_prompt: video, note: "预览模式：占位提示词，桌面版会调真实模型" };
}

/** 浏览器预览模式下的资产设定板假结果：提示词 + 各视角提示词，够长、含提示词、无禁用词 */
export function mockAssetPlan(inputs: Record<string, unknown>) {
  const name = String(inputs.asset_name ?? "未命名");
  const kind = String(inputs.asset_kind ?? "character");
  const anchor =
    kind === "character"
      ? `${name}，二十七八岁，偏瘦高个，黑色短发向后梳，左眉尾一道旧疤，深灰工装外套配暗红领口，主色冷灰`
      : `${name}，灰蓝磨砂外壳，圆角方箱，箱盖一道斜向划痕，主色冷灰，边缘压暗红胶条`;
  const tail = "，纯灰背景，正面平视，柔和顶光加侧补光，无多余投影，写实电影感画质，纹理清晰，边缘干净";
  const plan =
    kind === "character"
      ? [
          ["front", "正面全身站姿，双手自然下垂"],
          ["side", "左侧四分之三侧面，头部转动十五度"],
          ["detail", "面部细节特写，看清肤质与旧疤"],
        ]
      : [
          ["front", "正面平视全貌"],
          ["detail", "局部细节特写，看清材质与划痕"],
        ];
  const views = plan.map(([key, phrase]) => {
    let prompt = `${anchor}，${phrase}${tail}`;
    while (prompt.length < 165) prompt += "，材质与结构交代清楚";
    return { key, label: key === "front" ? "正面" : key === "side" ? "侧面" : "细节", prompt };
  });
  const look =
    kind === "character"
      ? {
          gender: "male",
          age: "二十七八岁",
          body: "偏瘦高个",
          face: "左眉尾一道旧疤",
          hair: "黑色短发向后梳",
          top: "深灰工装外套配暗红领口",
          bottom: "黑色工装裤",
          shoes: "旧跑鞋",
          extras: "右手工兵铲",
        }
      : null;
  return look ? { anchor, views, look } : { anchor, views };
}

/** 浏览器预览模式下的角色自动分析假结果：小传五字段 + 形象提示词 + 5 条视角提示词 + 音色 */
export function mockCastCard(inputs: Record<string, unknown>): CastAuto {
  const name = String(inputs.name ?? "未命名角色");
  const anchor = `${name}，三十岁上下，中等身材偏瘦，黑色短发贴头皮，方下颌，深灰粗布外套配暗红围巾，主色冷灰`;
  const tail = "，纯中性灰背景，柔和顶光加侧补光，写实电影感画质，织物纹理清晰，边缘干净，无文字无水印";
  const plan: [string, string, string][] = [
    ["front", "正面全身", "正面站姿，双臂自然下垂，单人全身完整入画，从头顶到鞋底全部可见，镜头位于腰部高度平视"],
    ["side", "45° 侧面", "身体向右转 45 度的侧面站姿，可见侧脸轮廓与外套侧面结构，单人全身完整入画"],
    ["back", "背面全身", "背对镜头的站姿，展示短发背面与外套背部缝线结构，单人全身完整入画"],
    ["face", "面部特写", "头部正面特写，看清额角碎发与下颌胡茬，中性表情"],
    ["detail", "服饰细节", "围巾与外套领口的局部特写，看清粗布纹理与磨边"],
  ];
  const views = plan.map(([key, label, phrase]) => {
    let prompt = `${anchor}，${phrase}${tail}`;
    while (prompt.length < 165) prompt += "，材质与结构交代清楚";
    return { key, label, prompt };
  });
  return {
    role: "配角，与主角同乡，负责递线索",
    gender: "male",
    identity: "县城修理铺老板，四十岁上下，独居，和主角父亲是旧识，手上常年有机油",
    personality: "说话短，先看人再开口，遇到追问就用干活岔开话题",
    goal: "想守住铺子不被拆，也想让主角别再追那件旧事",
    appearance: "四十岁上下，偏瘦，方脸，颧骨高，黑色短发贴头皮，鬓角有灰，深灰粗布外套配暗红围巾，手上有洗不掉的机油",
    anchor,
    views,
    voice: { rate: 0.95, emotion: "克制", desc: "偏低沉的中音，语速慢，尾音压得低" },
  };
}

/**
 * 预览模式的参考图影响面：只判「有没有图」，不比对文件时间，
 * 拿不准的一律 unknown（与后端同口径：绝不按「大概一致」兜底成 ok）。
 */

export function mockCastingImpact(db: MockDb, characterId: string): CastingImpact {
  const cid = characterId.trim();
  const ch = (db.character ?? []).find((r) => String(r.id ?? "") === cid);
  if (!cid || !ch) throw new Error(`角色不存在：${cid}`);
  const photos = (db.asset_photos ?? []).filter(
    (p) =>
      String(p.asset_id ?? "") === cid &&
      String(p.asset_type ?? "") === "character" &&
      !p.deleted_at,
  );
  const adopted = photos.find((p) => Number(p.adopted ?? 0) === 1);
  const pid = String(ch.project_id ?? "");
  const eps = (db.episode ?? []).filter((e) => String(e.project_id ?? "") === pid);
  const shots: CastingImpactShot[] = [];
  for (const ep of eps) {
    const eid = String(ep.id ?? "");
    for (const s of db.shot ?? []) {
      if (String(s.episode_id ?? "") !== eid || s.deleted_at) continue;
      let ids: string[] = [];
      try {
        const raw: unknown = JSON.parse(String(s.character_ids ?? "[]"));
        ids = Array.isArray(raw) ? raw.map((x) => String(x)) : [];
      } catch {
        ids = [];
      }
      if (!ids.includes(cid)) continue;
      const img = String(s.image_path ?? "").trim();
      shots.push({
        shot_id: String(s.id ?? ""),
        episode_id: eid,
        episode_index: Number(ep.index_no ?? 0),
        index_no: s.index_no == null ? null : Number(s.index_no),
        image_path: img,
        status: img ? "unknown" : "no_image",
        reason: img ? "预览模式不比对文件时间，按未知处理" : "这一镜还没有图",
        description: String(s.description ?? ""),
      });
    }
  }
  shots.sort((x, y) => x.episode_index - y.episode_index || (x.index_no ?? 0) - (y.index_no ?? 0));
  const counts = { total: shots.length, ok: 0, text: 0, stale: 0, no_image: 0, unknown: 0 };
  for (const s of shots) counts[s.status] += 1;
  return {
    character_id: cid,
    name: String(ch.name ?? ""),
    project_id: pid,
    adopted: String(adopted?.path ?? ""),
    counts,
    shots,
  };
}
