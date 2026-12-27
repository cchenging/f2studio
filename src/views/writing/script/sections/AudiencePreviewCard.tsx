/**
 * G-30 观众视角预演卡片：生成前对当前正文做纯本地启发式评估（不调外部模型）。
 * 纯展示：脚本变时即时重算，同时异步读后端真实镜头表口径校准。
 */
import { useEffect, useMemo, useState } from "react";
import { api, type Shot } from "../../../../lib/api";
import { evaluateAudiencePreview, type AudiencePreviewResult } from "../../../../lib/audiencePreview";
import { Badge, Button, Card } from "../../../../components/ui";

export function AudiencePreviewCard({ episodeId, script }: { episodeId?: string | number; script: string }) {
  const [remote, setRemote] = useState<AudiencePreviewResult | null>(null);
  const local = useMemo(() => evaluateAudiencePreview(script), [script]);

  useEffect(() => {
    const text = script.trim();
    if (!text) {
      setRemote(null);
      return;
    }
    let alive = true;
    void (async () => {
      try {
        const shots = episodeId ? await api.list<Shot>("shot", "episode_id", String(episodeId)) : [];
        const r = await api.audiencePreview(
          text,
          shots
            .filter((s) => !String(s.deleted_at ?? "").trim())
            .map((s) => ({ ...s } as Record<string, unknown>)),
        );
        if (alive) setRemote(r);
      } catch {
        if (alive) setRemote(null);
      }
    })();
    return () => {
      alive = false;
    };
  }, [episodeId, script]);

  const v = remote ?? local;
  const dims = [
    ["钩子强度", v.hook.score],
    ["前 3 秒信息", v.opening_3s.score],
    ["节奏", v.pace.score],
    ["结尾引导", v.ending.score],
  ] as const;

  return (
    <Card className="p-0">
      <details className="group">
        <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 p-3">
          <span className="text-body font-semibold text-ink-100">观众视角预演</span>
          <Badge tone={v.total >= 65 ? "ok" : "warn"}>{v.total} 分 · {v.grade}</Badge>
          <span className="text-micro text-ink-500">可选参考，不会修改正文</span>
          <span className="ml-auto text-micro text-ink-500 group-open:hidden">展开详细建议</span>
          <span className="ml-auto hidden text-micro text-ink-500 group-open:inline">收起</span>
        </summary>
        <div className="space-y-2 border-t border-ink-800 px-3 pb-3 pt-2">
          <span className="text-micro text-ink-500">{v.disclaimer}</span>
          <div className="flex flex-wrap gap-2">
            {dims.map(([label, score]) => (
              <span key={label} className="rounded border border-ink-800 bg-ink-900/50 px-2 py-0.5 text-micro text-ink-300">
                {label} {score}
              </span>
            ))}
            {v.pace.overlong_shots.length > 0 ? (
              <span className="text-micro text-amber-400/90">
                超长镜：{v.pace.overlong_shots.map((x) => x.shot_no).join("、")}
              </span>
            ) : null}
          </div>
          {v.suggestions.length > 0 ? (
            <div className="space-y-0.5">
              <div className="text-micro text-ink-400">三条改写建议</div>
              {v.suggestions.map((s, i) => (
                <div key={i} className="text-micro leading-5 text-ink-300">{i + 1}. {s}</div>
              ))}
            </div>
          ) : null}
          {!script.trim() ? (
            <Button size="sm" variant="ghost" disabled>先写正文再预演</Button>
          ) : null}
        </div>
      </details>
    </Card>
  );
}
