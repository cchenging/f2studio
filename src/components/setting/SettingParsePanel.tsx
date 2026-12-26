import type { SettingPayload } from "../../lib/api";
import { Badge, Card } from "../ui";
import { ParseGroup } from "./ParseGroup";

/** 结构化解析结果：角色 / 道具 / 场景三块，空块给一句话说明。 */
export function SettingParsePanel({ parsed }: { parsed: SettingPayload | null }) {
  return (
        <Card className="p-3">
          <div className="mb-2 text-micro font-medium text-ink-300">结构化解析</div>
          {parsed ? (
            <div className="max-h-[420px] space-y-2 overflow-auto">
              <div className="rounded-md bg-ink-950/40 p-2">
                <div className="mb-1 text-micro font-medium text-ink-300">世界观</div>
                <p className="whitespace-pre-wrap text-micro leading-relaxed text-ink-300">{String(parsed.world ?? "（空）")}</p>
              </div>
              <ParseGroup title="角色" count={(parsed.characters ?? []).length} empty="这一版没解析出角色：可在左侧 JSON 里手写 characters。">
                {(parsed.characters ?? []).map((c, i) => (
                  <div key={`c${i}`} className="rounded bg-ink-900/40 p-1.5">
                    <div className="flex items-center gap-1.5">
                      <Badge tone="accent">{c.role || "角色"}</Badge>
                      <span className="text-micro font-medium text-ink-200">{c.name || "（未命名）"}</span>
                    </div>
                    <p className="mt-1 text-micro leading-relaxed text-ink-500">
                      {[c.identity, c.personality, c.appearance, c.goal].filter(Boolean).join(" · ") || "（无描述）"}
                    </p>
                  </div>
                ))}
              </ParseGroup>
              <ParseGroup title="道具" count={(parsed.props ?? []).length} empty="这一版没解析出道具：可在左侧 JSON 里手写 props。">
                {(parsed.props ?? []).map((x, i) => (
                  <div key={`p${i}`} className="flex flex-wrap items-baseline gap-1.5">
                    <span className="text-micro font-medium text-ink-200">{x.name || "（未命名）"}</span>
                    {x.desc ? <span className="text-micro leading-relaxed text-ink-500">{x.desc}</span> : null}
                    {x.function ? <Badge tone="neutral">{x.function}</Badge> : null}
                  </div>
                ))}
              </ParseGroup>
              <ParseGroup title="场景" count={(parsed.locations ?? []).length} empty="这一版没解析出场景：可在左侧 JSON 里手写 locations。">
                {(parsed.locations ?? []).map((x, i) => (
                  <div key={`l${i}`} className="rounded bg-ink-900/40 p-1.5">
                    <span className="text-micro font-medium text-ink-200">{x.name || "（未命名）"}</span>
                    {x.atmosphere ? <Badge tone="accent">{x.atmosphere}</Badge> : null}
                    {x.desc ? <p className="mt-0.5 text-micro leading-relaxed text-ink-500">{x.desc}</p> : null}
                  </div>
                ))}
              </ParseGroup>
            </div>
          ) : (
            <p className="text-micro leading-relaxed text-ink-400">生成成功后这里会按「角色 / 道具 / 场景」分三块列出，点「设定入库」写入资产表。</p>
          )}
        </Card>
  );
}
