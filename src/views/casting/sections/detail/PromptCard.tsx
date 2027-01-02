/**
 * 角色设计提示词：正向提示词（sheet_prompt 唯一锚点）+ 负向提示词；
 * 生成前平铺「模板选择 + 自定义要求 + 带入复选」，点「生成提示词」才生成/重写，不自动落库。
 */
import { useEffect, useState } from "react";
import { Check, Loader2, Sparkles } from "lucide-react";
import { Button, Card, SaveBadge, Textarea } from "../../../../components/ui";
import {
  CHARACTER_DESIGN_TEMPLATES,
  DESIGN_CONTEXT_OPTIONS,
  type DesignContextKey,
} from "../../characterDesign";
import { canSavePrompt, promptDirtyOf } from "../../promptDraft";

export function PromptCard({
  statusKey,
  text,
  savedText,
  busy,
  designBusy,
  lookBlock,
  templateId,
  customReq,
  include,
  negativePrompt,
  onSave,
  onGenerateDesign,
  onTemplateChange,
  onCustomReqChange,
  onIncludeChange,
  onNegativeChange,
}: {
  statusKey?: string;
  text: string;
  /** 已落库基准值；与 text 不同即视为未保存（生成/兜底/手工编辑都置脏） */
  savedText?: string;
  busy?: boolean;
  designBusy?: boolean;
  lookBlock?: string;
  templateId: string;
  customReq: string;
  include: Record<DesignContextKey, boolean>;
  negativePrompt: string;
  onSave: (text: string) => void;
  onGenerateDesign: () => void;
  onTemplateChange: (id: string) => void;
  onCustomReqChange: (text: string) => void;
  onIncludeChange: (key: DesignContextKey, on: boolean) => void;
  onNegativeChange: (text: string) => void;
}) {
  const [draft, setDraft] = useState(text);
  useEffect(() => {
    setDraft(text);
  }, [text]);
  // 以已落库值为基准判脏：生成提示词只改 text（anchor）时仍可保存，不再把新内容误判为已保存
  const draftState = { anchor: draft, savedAnchor: savedText ?? text };
  const dirty = promptDirtyOf(draftState);
  return (
    <Card className="space-y-2 p-3">
      <div className="flex items-center gap-2">
        <span className="text-body font-semibold text-ink-100">正向提示词</span>
        <span className="text-micro text-ink-500">出图与生视频读取 · sheet_prompt</span>
        <span className="min-w-4 flex-1" />
        <SaveBadge statusKey={statusKey} />
        <Button
          size="sm"
          variant="outline"
          disabled={designBusy || busy}
          title="按所选角色设计模板生成分段提示词（首行模板名 + 面部特写 / 三视图 / 局部细节 / 画风）"
          onClick={onGenerateDesign}
        >
          {designBusy ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}
          {designBusy ? "生成中…" : "生成提示词"}
        </Button>
      </div>

      {/* 生成前模板与补全信息：平铺在提示词附近，不用折叠 */}
      <div className="space-y-1.5 rounded border border-ink-800 bg-ink-950/30 p-2">
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-micro text-ink-400">
            模板
            <select
              aria-label="角色设计模板"
              value={templateId}
              onChange={(e) => onTemplateChange(e.target.value)}
              className="rounded-ctl border border-ink-800 bg-ink-900 px-2 py-1 text-micro text-ink-200"
            >
              {CHARACTER_DESIGN_TEMPLATES.map((t) => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
            </select>
          </label>
          <input
            aria-label="自定义要求"
            value={customReq}
            onChange={(e) => onCustomReqChange(e.target.value)}
            placeholder="自定义要求（如：左眉旧疤、旧工装）"
            className="min-w-[160px] flex-1 rounded-ctl border border-ink-800 bg-ink-900 px-2 py-1 text-micro text-ink-200 outline-none"
          />
        </div>
        <div className="flex flex-wrap items-center gap-3 text-micro text-ink-400">
          <span>带入</span>
          {DESIGN_CONTEXT_OPTIONS.map((o) => (
            <label key={o.key} className="flex items-center gap-1 cursor-pointer">
              <input
                type="checkbox"
                checked={!!include[o.key]}
                onChange={(e) => onIncludeChange(o.key, e.target.checked)}
                className="h-3.5 w-3.5 accent-ember-500"
              />
              {o.label}
            </label>
          ))}
        </div>
      </div>

      <Textarea
        id="cast-anchor-input"
        rows={12}
        className="text-note leading-6"
        value={draft}
        placeholder="首行模板名 + 【面部特写】/【三视图】/【局部细节】/【画风】，点「生成提示词」按模板生成"
        onChange={(e) => setDraft(e.target.value)}
      />
      {lookBlock ? (
        <p className="rounded border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-micro leading-5 text-amber-200">
          {lookBlock}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant={dirty ? "primary" : "outline"}
          disabled={!canSavePrompt(draftState, busy)}
          title={!dirty ? "提示词已保存；点「生成提示词」或手动修改后可再保存" : "保存当前提示词到 sheet_prompt / appearance / views_json"}
          onClick={() => onSave(draft)}
        >
          {busy ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />}
          {busy ? "保存中…" : "保存提示词"}
        </Button>
        {dirty ? (
          <span className="text-micro font-semibold text-emerald-300">待保存 · 点「保存提示词」生效</span>
        ) : null}
      </div>

      <div className="space-y-1 border-t border-ink-800 pt-2">
        <div className="flex items-center gap-2 text-micro text-ink-400">
          <span>负向提示词</span>
          <span className="text-ink-500">随请求传，通道不支持时自动忽略并说明</span>
        </div>
        <Textarea
          id="cast-negative-input"
          rows={2}
          className="text-micro leading-5"
          value={negativePrompt}
          placeholder="多余手指、换脸、服装不一致、三视图不一致、模糊、水印…"
          onChange={(e) => onNegativeChange(e.target.value)}
        />
      </div>
    </Card>
  );
}
