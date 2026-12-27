import type { FlowFacts, FlowStaleNote } from "./types";
import type { WorkspaceKey } from "../../store";

/** 把版本指纹等技术细节换成普通用户能理解的话。 */
export function humanStaleDetail(detail: string | null | undefined, fallback = ""): string {
  const text = String(detail ?? "").trim();
  if (!text || /[0-9a-f]{12}/i.test(text)) return fallback;
  return text;
}

/** 脏节点 → 该去哪个阶段、怎么说明。顺序按产线先后，保证第一条永远是最靠上游的毛病 */
const STALE_RULES: {
  node: string;
  label: string;
  goto: WorkspaceKey;
  /**
   * 严重度：0 = 再往下走就会产出废片（正文变了还要出图 / 分镜变了还要合成），
   * 1 = 已有产物作废（成片要重合成），2 = 建议核对（设定 / 大纲变了，正文可能对不上）。
   * 徽章只显示最严重的一条，所以这里必须按后果排，不能按产线排 ——
   * 否则「大纲待核对」会把「正文改过，15 镜全废」这种必须处理的事顶掉。
   */
  rank: number;
  /** 该去哪个页面处理（写进提示里的中文名） */
  spot: string;
  /** 只有下游真的存在产出时才值得提示（否则过期也无东西作废） */
  when: (f: FlowFacts) => boolean;
  /** 只说「现象」，不说「去哪儿」——去哪儿由 spot 统一拼，避免两处措辞打架 */
  text: (f: FlowFacts, detail: string) => string;
}[] = [
  {
    node: "setting",
    label: "设定",
    goto: "writing",
    rank: 2,
    spot: "剧本创作",
    when: (f) => f.hasScript,
    text: () => "世界观 / 人物设定改过，依赖它的正文可能对不上",
  },
  {
    node: "outline",
    label: "大纲",
    goto: "writing",
    rank: 2,
    spot: "剧本创作",
    when: (f) => f.hasScript,
    text: () => "分集规划 / 大纲改过，本集正文是基于旧大纲写的",
  },
  {
    node: "script",
    label: "正文",
    goto: "storyboard",
    rank: 0,
    spot: "分镜",
    when: (f) => f.shotTotal > 0,
    text: (f, d) => {
      const why = d || `正文改过，现有 ${f.shotTotal} 镜是基于旧正文拆的`;
      return `${why}；重算后再往「分镜制作」「合成」走`;
    },
  },
  {
    node: "shots",
    label: "分镜",
    goto: "shoot",
    rank: 0,
    spot: "视频生成",
    when: (f) => f.imageOk > 0 || f.videoOk > 0 || f.audioOk > 0,
    text: (f, d) =>
      d || `分镜对不上当前设定，已出的静帧 ${f.imageOk} / 视频 ${f.videoOk} / 配音 ${f.audioOk} 可能要重出`,
  },
  {
    node: "images",
    label: "静帧",
    goto: "compose",
    rank: 1,
    spot: "音画同步",
    when: (f) => f.hasCompose,
    text: (_, d) => d || "静帧重出过，成片还是按旧画面合成的",
  },
  {
    node: "videos",
    label: "视频",
    goto: "compose",
    rank: 1,
    spot: "音画同步",
    when: (f) => f.hasCompose,
    text: (_, d) => d || "视频重出过，成片还是按旧视频合成的",
  },
  {
    node: "compose",
    label: "成片",
    goto: "compose",
    rank: 1,
    spot: "音画同步",
    when: (f) => f.hasCompose,
    text: (_, d) => d || "素材改过之后还没重合成",
  },
];

/**
 * 把 stale_keys 翻译成「人话 + 去哪儿」，并**按后果严重度排序**。
 *
 * 只做确定性提示，不锁门：过期不代表这条路不能走，只代表走了会拿到旧产物。
 * 没有剧集时一律不提示（还没进入产线，说过期只会造成噪音）。
 */
export function staleNotesOf(f: FlowFacts): FlowStaleNote[] {
  if (!f.hasEpisode || f.staleKeys.length === 0) return [];
  const keys = new Set(f.staleKeys);
  const details = f.staleDetails ?? {};
  return STALE_RULES.filter((r) => keys.has(r.node) && r.when(f))
    .sort((a, b) => a.rank - b.rank)
    .map((r) => {
      // 后端 detail 有时带指纹对比（「记录 9f2c… ≠ 当前 7c87…」），用户看不懂也不关心；
      // 这类只说明「哪个 hash 对不上」的技术串一律换成兜底文案，detail 只保留人话部分。
      const human = humanStaleDetail(details[r.node]);
      const why = r.text(f, human);
      return {
        node: r.node,
        label: r.label,
        text: `${why}；先到「${r.spot}」处理`,
        goto: r.goto,
        rank: r.rank,
      };
    });
}
