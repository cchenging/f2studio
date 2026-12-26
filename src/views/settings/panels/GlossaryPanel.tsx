/**
 * 项目词典入口（G-03）：把已有的 project.glossary 能力接成可直接编辑的设置页。
 *
 * 为什么需要：后端 prompt_build.rs::apply_glossary 与前端 lib/glossary.ts 都吃
 * project.glossary（style_terms / appearance_terms / rewrite_rules / banned_terms），
 * 但此前全站没有编辑入口，用户只能手写 JSON。
 *
 * 口径：结构化表单与原始 JSON 双向切换；保存走 glossary_get/glossary_set，
 * 并刷新全局项目列表，让下游拆镜与提示词立即读到最新词典。
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { BookMarked, Plus, Trash2 } from "lucide-react";
import { Button, Card, SectionTitle, toast } from "../../../components/ui";
import { api } from "../../../lib/api";
import {
  applyGlossary,
  countGlossary,
  isGlossaryTextValid,
  parseGlossary,
  toGlossaryText,
  type GlossaryEntry,
  type GlossaryRule,
} from "../../../lib/glossary";
import { useApp } from "../../../store";

const SAMPLE = "冷艳的女主身穿性感黑色长裙，精致妆容，站在高级感霓虹街道上";
const lines = (arr: string[]) => arr.join("\n");
const splitLines = (s: string) =>
  s.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);

export function GlossaryPanel() {
  const { project, reloadProjects } = useApp();
  const [entry, setEntry] = useState<GlossaryEntry>(() => parseGlossary(""));
  const [raw, setRaw] = useState(() => toGlossaryText(parseGlossary("")));
  const [rawMode, setRawMode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);

  const pid = project?.id ?? "";

  const load = useCallback(async () => {
    if (!pid) {
      setEntry(parseGlossary(""));
      setRaw(toGlossaryText(parseGlossary("")));
      setLoaded(true);
      return;
    }
    try {
      const obj = await api.glossaryGet(pid);
      const e = parseGlossary(JSON.stringify(obj ?? {}));
      setEntry(e);
      setRaw(toGlossaryText(e));
    } catch (err) {
      toast({ tone: "err", text: `项目词典读取失败：${String(err)}` });
    } finally {
      setLoaded(true);
    }
  }, [pid]);

  useEffect(() => {
    setLoaded(false);
    void load();
  }, [load]);

  const jsonText = useMemo(() => (rawMode ? raw : toGlossaryText(entry)), [rawMode, raw, entry]);
  const valid = useMemo(() => isGlossaryTextValid(jsonText), [jsonText]);
  const preview = useMemo(() => applyGlossary(SAMPLE, jsonText), [jsonText]);
  const count = useMemo(() => countGlossary(parseGlossary(jsonText)), [jsonText]);
  const ruleCount = useMemo(() => parseGlossary(jsonText).rewrite_rules.length, [jsonText]);

  const switchMode = (nextRaw: boolean) => {
    if (nextRaw) {
      setRaw(toGlossaryText(entry));
      setRawMode(true);
    } else {
      const parsed = valid ? parseGlossary(jsonText) : entry;
      setEntry(parsed);
      setRaw(toGlossaryText(parsed));
      setRawMode(false);
    }
  };

  const save = async () => {
    if (!pid) return toast({ tone: "err", text: "先选一个项目再保存词典" });
    if (!valid) return toast({ tone: "err", text: "JSON 格式有误，先修正再保存" });
    const next = parseGlossary(jsonText);
    setBusy(true);
    try {
      await api.glossarySet(pid, JSON.parse(toGlossaryText(next)) as Record<string, unknown>);
      setEntry(next);
      setRaw(toGlossaryText(next));
      await reloadProjects();
      toast({ tone: "ok", text: `项目词典已保存：${countGlossary(next)} 条术语 / ${next.rewrite_rules.length} 条改写` });
    } catch (err) {
      toast({ tone: "err", text: `保存失败：${String(err)}` });
    } finally {
      setBusy(false);
    }
  };

  const setList = (key: "style_terms" | "appearance_terms" | "banned_terms", text: string) => {
    setEntry((prev) => ({ ...prev, [key]: splitLines(text) }));
  };
  const setRule = (i: number, patch: Partial<GlossaryRule>) => {
    setEntry((prev) => ({
      ...prev,
      rewrite_rules: prev.rewrite_rules.map((r, idx) => (idx === i ? { ...r, ...patch } : r)),
    }));
  };
  const addRule = () => {
    setEntry((prev) => ({ ...prev, rewrite_rules: [...prev.rewrite_rules, { intent: "", render: "" }] }));
  };
  const delRule = (i: number) => {
    setEntry((prev) => ({ ...prev, rewrite_rules: prev.rewrite_rules.filter((_, idx) => idx !== i) }));
  };

  const field = "w-full rounded-ctl border border-ink-700 bg-ink-950 px-2.5 py-2 text-note text-ink-100 outline-none focus:border-ember-500";

  return (
    <div className="space-y-4">
      <SectionTitle>项目词典</SectionTitle>
      <Card>
        <div className="flex flex-wrap items-center gap-2">
          <BookMarked size={16} className="text-ember-500" />
          <span className="text-body text-ink-100">{project?.title ?? "未选项目"}</span>
          <span className="text-note text-ink-500">
            {loaded ? `${count} 条术语 · ${ruleCount} 条改写规则` : "读取中…"}
          </span>
          <div className="ml-auto flex items-center gap-2">
            <Button size="sm" variant={rawMode ? "primary" : "ghost"} onClick={() => switchMode(true)}>
              JSON 编辑
            </Button>
            <Button size="sm" variant={rawMode ? "ghost" : "primary"} onClick={() => switchMode(false)}>
              表单编辑
            </Button>
            <Button size="sm" disabled={busy || !pid || !valid} onClick={() => void save()}>
              {busy ? "保存中…" : "保存词典"}
            </Button>
          </div>
        </div>
        <p className="mt-2 text-note text-ink-500">
          生效顺序：先按「改写规则」逐条字面替换，再删「禁用词」并清理多余逗号；风格词与外观词追加到提示词末尾。
        </p>
      </Card>

      {rawMode ? (
        <Card>
          <div className="mb-2 flex items-center justify-between">
            <span className="text-body font-medium text-ink-100">原始 JSON</span>
            <span className={valid ? "text-note text-ink-500" : "text-note text-signal-err-deep"}>
              {valid ? "格式有效" : "JSON 无效，保存已禁用"}
            </span>
          </div>
          <textarea
            value={raw}
            onChange={(e) => setRaw(e.target.value)}
            rows={18}
            spellCheck={false}
            className={`${field} f2-mono`}
          />
        </Card>
      ) : (
        <>
          <Card>
            <div className="mb-2 text-body font-medium text-ink-100">风格词（style_terms）</div>
            <p className="mb-2 text-note text-ink-500">一行一条，追加到镜头画面提示词；例：国漫厚涂，电影级光影</p>
            <textarea rows={3} value={lines(entry.style_terms)} onChange={(e) => setList("style_terms", e.target.value)} className={field} />
          </Card>
          <Card>
            <div className="mb-2 text-body font-medium text-ink-100">外观锚点词（appearance_terms）</div>
            <p className="mb-2 text-note text-ink-500">一行一条，用于锁角色造型一致性；例：黑色及肩直发，杏仁眼</p>
            <textarea rows={3} value={lines(entry.appearance_terms)} onChange={(e) => setList("appearance_terms", e.target.value)} className={field} />
          </Card>
          <Card>
            <div className="mb-2 flex items-center gap-2">
              <span className="text-body font-medium text-ink-100">禁用词（banned_terms）</span>
              <Button size="sm" variant="ghost" onClick={addRule}>
                <Plus size={14} /> 新增改写规则
              </Button>
            </div>
            <p className="mb-2 text-note text-ink-500">一行一条，命中后直接从提示词删除；例：精致、高级感、性感</p>
            <textarea rows={3} value={lines(entry.banned_terms)} onChange={(e) => setList("banned_terms", e.target.value)} className={field} />
          </Card>
          <Card>
            <div className="mb-2 text-body font-medium text-ink-100">可拍化改写规则（rewrite_rules）</div>
            <div className="space-y-2">
              {entry.rewrite_rules.length === 0 ? (
                <p className="text-note text-ink-500">暂无改写规则，点右上「新增改写规则」把抽象词换成可拍画面。</p>
              ) : (
                entry.rewrite_rules.map((r, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <input
                      placeholder="原词（intent）"
                      value={r.intent}
                      onChange={(e) => setRule(i, { intent: e.target.value })}
                      className={`${field} w-[32%]`}
                    />
                    <span className="text-note text-ink-500">→</span>
                    <input
                      placeholder="可拍画面（render）"
                      value={r.render}
                      onChange={(e) => setRule(i, { render: e.target.value })}
                      className={`${field} flex-1`}
                    />
                    <button
                      type="button"
                      onClick={() => delRule(i)}
                      title="删除这条规则"
                      className="f2-focus grid h-8 w-8 shrink-0 place-items-center rounded-ctl text-ink-400 hover:bg-ink-800 hover:text-signal-err-deep"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))
              )}
            </div>
          </Card>
        </>
      )}

      <Card>
        <div className="mb-2 text-body font-medium text-ink-100">实时预览（示例提示词）</div>
        <div className="rounded-ctl bg-ink-950 p-3 text-note">
          <div className="text-ink-500">原文：{SAMPLE}</div>
          <div className="mt-1 text-ink-100">应用后：{preview}</div>
        </div>
      </Card>
    </div>
  );
}
