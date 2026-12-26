import { api, type Shot } from "../api";
import type { EpisodeRunCtx } from "./episodeCtx";
import { errText } from "./shared";

/** 出图阶段：只补缺图镜头，失败只记数不中断 */
export async function runImagesStage(ctx: EpisodeRunCtx): Promise<boolean> {
  if (ctx.want.media && ctx.steps.includes("images")) {
    ctx.progress(`第${ctx.epNo}集 · 批量出图`);
    try {
      const shots = (await api.list<Shot>("shot", "episode_id", ctx.episode.id)).filter((s) => !s.image_path);
      if (shots.length === 0) {
        ctx.push("images", true, "没有缺图的镜头");
      } else {
        let ok = 0;
        let fail = 0;
        let firstErr = "";
        for (const s of shots) {
          if (ctx.halt()) {
            ctx.push("images", false, `已中止，完成 ${ok}/${shots.length}`);
            return false;
          }
          try {
            await api.imageGenerate(s.id);
            ok += 1;
          } catch (e) {
            fail += 1;
            if (!firstErr) firstErr = `镜头${s.index_no}：${errText(e)}`;
          }
        }
        ctx.push("images", fail === 0, `成功 ${ok}/${shots.length}${fail ? `，失败 ${fail}（${firstErr}）` : ""}`);
      }
    } catch (e) {
      ctx.push("images", false, errText(e));
    }
  }
  return true;
}

/** 生视频阶段：只补缺视频镜头，失败只记数不中断 */
export async function runVideosStage(ctx: EpisodeRunCtx): Promise<boolean> {
  if (ctx.want.media && ctx.steps.includes("videos")) {
    ctx.progress(`第${ctx.epNo}集 · 批量生视频`);
    try {
      const shots = (await api.list<Shot>("shot", "episode_id", ctx.episode.id)).filter((s) => !s.video_path);
      if (shots.length === 0) {
        ctx.push("videos", true, "没有缺视频的镜头");
      } else {
        let ok = 0;
        let fail = 0;
        let firstErr = "";
        for (const s of shots) {
          if (ctx.halt()) {
            ctx.push("videos", false, `已中止，完成 ${ok}/${shots.length}`);
            return false;
          }
          try {
            await api.videoGenerate(s.id);
            ok += 1;
          } catch (e) {
            fail += 1;
            if (!firstErr) firstErr = `镜头${s.index_no}：${errText(e)}`;
          }
        }
        ctx.push("videos", fail === 0, `成功 ${ok}/${shots.length}${fail ? `，失败 ${fail}（${firstErr}）` : ""}`);
      }
    } catch (e) {
      ctx.push("videos", false, errText(e));
    }
  }
  return true;
}
