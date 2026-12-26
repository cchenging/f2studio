// 小传：基本信息 / 性别 / 身份 / 性格 / 目标的只读-可编辑表单（P3 拆分自 sections/CastDetailCards.tsx，只移动不改逻辑）。
import { Check } from "lucide-react";
import { cn } from "../../../../lib/utils";
import { Button, Card, Field, Input, SaveBadge, Textarea } from "../../../../components/ui";
import type { BioCardProps, BioData } from "./types";

export function BioCard(p: BioCardProps) {
  const bio = p.bio;
  const set = (patch: BioData) => p.onBio((s) => ({ ...(s ?? {}), ...patch }) as BioData);
  const gender = String(bio?.gender ?? "unspecified");
  return (
    <Card className="space-y-2 p-3">
      <div className="flex items-center gap-2">
        <span className="text-body font-semibold text-ink-100">小传</span>
        <span className="text-micro text-ink-600">身份与动机，出图与提示词都读这里</span>
      </div>
      <div className="text-micro font-medium text-ink-400">基本信息</div>
      <Field label="名称">
        <Input value={String(bio?.name ?? "")} onChange={(e) => set({ name: e.target.value })} />
      </Field>
      <Field
        label={gender === "unspecified" ? "性别（必须选）" : "性别"}
        hint="出图与提示词都靠它；不选的话模型自己猜，最容易男变女"
      >
        <div
          className={cn(
            "flex gap-1.5 rounded-md p-1",
            gender === "unspecified" ? "bg-amber-500/10 ring-1 ring-amber-500/30" : "",
          )}
        >
          {[
            { v: "male", t: "男" },
            { v: "female", t: "女" },
            { v: "other", t: "其他" },
            { v: "unspecified", t: "未指定" },
          ].map((g) => {
            const on = String(bio?.gender ?? "") === g.v;
            return (
              <button
                key={g.v}
                type="button"
                onClick={() => set({ gender: g.v })}
                className={cn(
                  "f2-focus rounded-md px-3 py-1 text-micro transition-colors",
                  on ? "bg-ember-500/15 text-ember-200" : "bg-ink-950/50 text-ink-400 hover:text-ink-200",
                )}
              >
                {g.t}
              </button>
            );
          })}
        </div>
      </Field>
      <Field label="身份 / 定位" hint="一句话说清这个角色在剧里的位置">
        <Input value={String(bio?.role ?? "")} placeholder="主角 / 反派 / 配角" onChange={(e) => set({ role: e.target.value })} />
      </Field>
      <div className="border-t border-white/5 pt-2 text-micro font-medium text-ink-400">设定</div>
      <Field label="身份设定">
        <Input value={String(bio?.identity ?? "")} placeholder="如：退役刑警" onChange={(e) => set({ identity: e.target.value })} />
      </Field>
      <Field label="性格">
        <Textarea
          rows={2}
          className="text-micro leading-5"
          value={String(bio?.personality ?? "")}
          placeholder="如：外冷内热，嘴硬心软"
          onChange={(e) => set({ personality: e.target.value })}
        />
      </Field>
      <Field label="目标">
        <Textarea
          rows={2}
          className="text-micro leading-5"
          value={String(bio?.goal ?? "")}
          placeholder="这一季 / 这一集里想达成什么"
          onChange={(e) => set({ goal: e.target.value })}
        />
      </Field>
      <div className="flex items-center gap-2">
        <Button size="sm" variant="primary" onClick={p.onSave}>
          <Check size={12} /> 保存小传
        </Button>
        <SaveBadge statusKey={p.statusKey} />
      </div>
    </Card>
  );
}