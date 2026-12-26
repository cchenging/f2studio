// 描述与提示词：固定外观串的编辑、保存与按此重出全部视角（P3 拆分自 sections/CastDetailCards.tsx，只移动不改逻辑）。
import { Check, Loader2, Wand2 } from "lucide-react";
import { Button, Card, Field, Textarea } from "../../../../components/ui";
import { ACTIONS, actionLabel } from "../../../../lib/actions";
import type { AnchorCardProps } from "./types";

export function AnchorCard(p: AnchorCardProps) {
  const len = p.anchor.trim().length;
  return (
    <Card className="space-y-2 p-3">
      <div className="flex items-center gap-2">
        <span className="text-body font-semibold text-ink-100">描述与提示词</span>
        <span className="text-micro text-ink-600">40–70 字提示词，每张视角图都会强制前置</span>
      </div>
      <Field label="" hint="把不可变外观压成一句话：主体 + 发型/材质 + 服装 + 主色 + 标志性特征">
        <Textarea
          id="cast-anchor-input"
          rows={4}
          className="text-micro leading-5"
          value={p.anchor}
          placeholder="例如：黑发短寸，灰色工装，右眉有一道旧疤，身形精瘦"
          onChange={(e) => p.onAnchor(e.target.value)}
        />
      </Field>
      {p.lookBlock ? (
        <p className="rounded border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-micro leading-5 text-amber-200">
          {p.lookBlock}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-micro text-ink-500">{len} 字</span>
        <Button size="sm" variant="ghost" title="读回「固定外观串」原值（还未保存）" onClick={p.onReimport}>
          从设定重新带入
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={p.sheetBusy || !!p.lookBlock}
          title={p.lookBlock || "保存当前提示词（同时写回固定外观串）"}
          onClick={p.onSave}
        >
          <Check size={12} /> {p.sheetBusy ? "保存中…" : "保存提示词"}
        </Button>
        <Button
          size="sm"
          variant="primary"
          disabled={p.castingBusy || p.sheetBusy || !len || !!p.lookBlock}
          title={p.lookBlock || "按当前描述重出全部视角（正面自动成为参考图基准）"}
          onClick={p.onGenCasting}
        >
          {p.castingBusy ? <Loader2 size={12} className="animate-spin" /> : <Wand2 size={12} />}
          {p.castingBusy ? "出图中…" : p.adopted ? actionLabel("genImage", "regen") : ACTIONS.genImage.label}
        </Button>
      </div>
    </Card>
  );
}