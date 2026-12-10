import { useCallback, useEffect, useMemo, useState } from "react";
import { BookOpen, Copy, FolderOpen, RefreshCw, ShieldCheck } from "lucide-react";
import { Badge, Button, Card, EmptyState, SectionTitle } from "../components/ui";
import { api, isTauri, type SkillList, type SkillPreview } from "../lib/api";
import { cn } from "../lib/utils";

/** 阶段文件序号，例如 10-asset.md → 10 */
function fileNo(file: string): string {
  const m = /^(\d{2})-/.exec(file);
  return m ? m[1] : "--";
}

export function SkillsView() {
  const [list, setList] = useState<SkillList | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [stage, setStage] = useState("");
  const [preview, setPreview] = useState<SkillPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [copied, setCopied] = useState(false);

  const loadList = useCallback(async () => {
    setLoading(true);
    setErr("");
    try {
      const res = await api.skillList();
      setList(res);
      setStage((cur) => cur || (res.items.find((i) => i.loaded)?.stage ?? res.items[0]?.stage ?? ""));
    } catch (e) {
      setErr(String((e as Error)?.message ?? e));
      setList(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    if (!stage) {
      setPreview(null);
      return;
    }
    let alive = true;
    setPreviewLoading(true);
    api
      .skillPreview(stage)
      .then((p) => {
        if (alive) setPreview(p);
      })
      .catch((e) => {
        if (alive) setPreview({ stage, chars: 0, text: `读取失败：${String((e as Error)?.message ?? e)}` });
      })
      .finally(() => {
        if (alive) setPreviewLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [stage]);

  const loadedCount = useMemo(() => list?.items.filter((i) => i.loaded).length ?? 0, [list]);
  const active = useMemo(() => list?.items.find((i) => i.stage === stage), [list, stage]);

  async function copyText() {
    if (!preview?.text) return;
    try {
      await navigator.clipboard.writeText(preview.text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      setErr("复制失败，可手动全选文本框内容");
    }
  }

  return (
    <div className="space-y-4">
      <SectionTitle
        extra={
          <div className="flex items-center gap-2">
            {list ? (
              <Badge tone={loadedCount === list.count ? "ok" : "warn"}>
                已加载 {loadedCount}/{list.count}
              </Badge>
            ) : null}
            {!isTauri() ? <Badge tone="accent">浏览器预览</Badge> : null}
            <Button size="sm" variant="outline" onClick={() => void loadList()} disabled={loading}>
              <RefreshCw size={12} className={loading ? "animate-spin" : ""} />
              重新读取
            </Button>
            {isTauri() && list?.dir ? (
              <Button size="sm" variant="ghost" onClick={() => void api.openDirectory(list.dir).catch(() => undefined)}>
                <FolderOpen size={12} />
                打开目录
              </Button>
            ) : null}
          </div>
        }
      >
        技能包
      </SectionTitle>

      <Card className="px-3.5 py-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <div className="flex items-center gap-1.5 text-[12px] text-ink-400">
            <ShieldCheck size={13} className="text-ember-400" />
            <span className="text-ink-300">每个阶段实际注入的提示词 = 通用铁律 + 阶段方法</span>
          </div>
          <div className="ml-auto min-w-0 max-w-[520px] truncate font-mono text-[11.5px] text-ink-500" title={list?.dir ?? ""}>
            {list?.dir || "（未找到技能包目录）"}
          </div>
        </div>
      </Card>

      {err ? (
        <div className="rounded-md border border-red-900/60 bg-red-950/40 px-3 py-2 text-[12px] text-red-300">{err}</div>
      ) : null}

      {loading && !list ? (
        <div className="rounded-lg border border-dashed border-ink-800 px-6 py-12 text-center text-[12px] text-ink-500">
          正在读取技能包…
        </div>
      ) : !list || list.items.length === 0 ? (
        <EmptyState
          title="没有读到技能包"
          desc="检查 src-tauri/resources/skills 是否存在。桌面版打包后应位于资源目录的 skills 子目录下。"
        />
      ) : (
        <div className="flex gap-4">
          <div className="max-h-[calc(100vh-160px)] w-[300px] shrink-0 space-y-0.5 overflow-y-auto pr-1">
            {list.items.map((it) => {
              const on = it.stage === stage;
              return (
                <button
                  key={it.stage}
                  onClick={() => setStage(it.stage)}
                  className={cn(
                    "f2-focus flex w-full items-center gap-2 rounded-md border px-2.5 py-1.5 text-left transition-colors",
                    on
                      ? "border-ember-500/50 bg-ink-850"
                      : "border-transparent hover:border-ink-800 hover:bg-ink-850/60",
                  )}
                >
                  <span className={cn("shrink-0 font-mono text-[11px]", on ? "text-ember-400" : "text-ink-600")}>
                    {fileNo(it.file)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className={cn("block truncate text-[12.5px] font-medium", on ? "text-ink-100" : "text-ink-300")}>
                      {it.title || it.file}
                    </span>
                    <span className="mt-0.5 flex items-center gap-1.5">
                      <span className="truncate font-mono text-[10.5px] text-ink-500">{it.file}</span>
                      <Badge tone={it.loaded ? "ok" : "err"} className="shrink-0 px-1 py-0 text-[10px]">
                        {it.loaded ? "已加载" : "缺失"}
                      </Badge>
                    </span>
                  </span>
                </button>
              );
            })}
          </div>

          <Card className="flex min-w-0 flex-1 flex-col">
            <div className="flex shrink-0 items-center gap-2 border-b border-ink-800 px-3.5 py-2.5">
              <BookOpen size={13} className="shrink-0 text-ink-500" />
              <div className="min-w-0">
                <div className="truncate text-[12.5px] font-semibold text-ink-100">{active?.title || "未选择阶段"}</div>
                <div className="truncate font-mono text-[11px] text-ink-500">
                  {active?.file || "-"} · 阶段键 {active?.stage || "-"}
                </div>
              </div>
              <div className="ml-auto flex shrink-0 items-center gap-2">
                <Badge tone="neutral">{preview?.chars ?? 0} 字</Badge>
                <Button size="sm" variant="outline" onClick={() => void copyText()} disabled={!preview?.text}>
                  <Copy size={12} />
                  {copied ? "已复制" : "复制全文"}
                </Button>
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-auto px-3.5 py-3">
              {previewLoading ? (
                <p className="text-[12px] text-ink-500">读取中…</p>
              ) : preview?.text ? (
                <pre className="whitespace-pre-wrap break-words text-[12.5px] leading-[1.75] text-ink-200">{preview.text}</pre>
              ) : (
                <p className="text-[12px] text-ink-500">该阶段暂无技能文本，生成时只会带上通用铁律。</p>
              )}
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}