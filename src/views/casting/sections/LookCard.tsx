/**
 * LookCard：角色抽屉里的「造型」分区（G-17 IP 级角色一致性）。
 *
 * 九项逐项可改，失焦即保存（与项目既有的「无感保存」一致）。
 * 六项必填（性别 / 年龄段 / 发型发色 / 上装 / 下装 / 鞋）缺一项就标黄并阻断锚点与定妆出图：
 * 缺下装/鞋是「出图没裤子」的直接来源，必须在花钱前看见，也必须堵死。
 */
import { useEffect, useState } from "react";
import { Field, Input } from "../../../components/ui";
import { cn } from "../../../lib/utils";
import {
  GENDER_OPTIONS,
  LOOK_REQUIRED_TOTAL,
  genderWord,
  lookFilled,
  lookGaps,
  lookLabel,
  lookToAnchor,
  normalizeGender,
  type Look,
} from "../../../lib/look";

const FIELDS: { key: keyof Look; label: string; ph: string; wide?: boolean }[] = [
  { key: "age", label: lookLabel("age"), ph: "二十七八岁" },
  { key: "body", label: lookLabel("body"), ph: "偏瘦、肩窄" },
  { key: "hair", label: lookLabel("hair"), ph: "短寸黑发、发际线偏高" },
  { key: "face", label: lookLabel("face"), ph: "窄长脸、左眉尾旧疤", wide: true },
  { key: "top", label: lookLabel("top"), ph: "洗白的深灰冲锋衣，袖口磨破", wide: true },
  { key: "bottom", label: lookLabel("bottom"), ph: "黑色工装裤，膝部有补丁", wide: true },
  { key: "shoes", label: lookLabel("shoes"), ph: "旧跑鞋，鞋头开裂、沾泥", wide: true },
  { key: "extras", label: lookLabel("extras"), ph: "右手工兵铲、左手腕红绳", wide: true },
];

export function LookCard({
  look,
  onSave,
}: {
  look: Look;
  onSave: (next: Look) => void | Promise<void>;
}) {
  const [draft, setDraft] = useState<Look>(look);
  // 切角色或外部重载时同步（用稳定签名避免每次渲染覆盖正在输入的内容）
  const sig = JSON.stringify(look);
  useEffect(() => {
    setDraft(look);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);

  const gaps = lookGaps(draft);
  const filled = lookFilled(draft);
  const anchor = lookToAnchor(draft);
  const gender = normalizeGender(draft.gender);

  const commit = (patch: Partial<Look>) => {
    const next = { ...draft, ...patch };
    setDraft(next);
    void onSave(next);
  };

  return (
    <div
      id="cast-look-card"
      className="space-y-2 rounded-card border border-ink-800 bg-ink-900/60 p-3"
      data-look-filled={filled}
      data-look-gaps={gaps.join(",")}
    >
      <div className="flex items-center gap-2">
        <span className="text-note font-semibold text-ink-200">造型</span>
        <span className="text-micro text-ink-500">6 项必填写死，按固定顺序拼成 IP 锚点</span>
        <span
          className={cn(
            "ml-auto rounded px-1.5 py-0.5 text-micro tabular-nums",
            gaps.length === 0 ? "bg-emerald-950/70 text-emerald-300" : "bg-amber-500/10 text-amber-300",
          )}
          title="必填项：性别 / 年龄段 / 发型发色 / 上装 / 下装 / 鞋"
        >
          必填 {filled}/{LOOK_REQUIRED_TOTAL}
        </span>
        <span className="text-micro tabular-nums text-ink-500">{anchor.length} 字</span>
      </div>

      {gaps.length > 0 ? (
        <div className="rounded border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-micro leading-5 text-amber-200">
          还缺：{gaps.join("、")} —— 补齐前不会生成/更新锚点，也不能出定妆图；缺下装或鞋时下半身只能靠模型自由发挥
        </div>
      ) : (
        <div className="rounded border border-emerald-500/25 bg-emerald-500/10 px-2 py-1 text-micro leading-5 text-emerald-200">
          IP 造型已锁：6 项必填齐全，锚点会原样进入每一集、每一镜的出图与生视频提示词。
        </div>
      )}

      <Field label={`${lookLabel("gender")}（必填）`} hint="与锚点一起写死，避免模型把同一角色画成另一个性别">
        <div
          className={cn(
            "flex gap-1.5 rounded-md p-1",
            gaps.includes(lookLabel("gender")) ? "bg-amber-500/10 ring-1 ring-amber-500/30" : "bg-ink-950/40",
          )}
        >
          {GENDER_OPTIONS.map((g) => {
            const on = gender === g.v;
            return (
              <button
                key={g.v}
                type="button"
                className={cn(
                  "f2-focus rounded-md px-3 py-1 text-micro transition-colors",
                  on ? "bg-ember-500/15 text-ember-200" : "bg-ink-950/50 text-ink-400 hover:text-ink-200",
                )}
                onClick={() => commit({ gender: g.v })}
              >
                {g.t}
              </button>
            );
          })}
          <span className="ml-auto self-center pr-1 text-micro text-ink-600">
            {gaps.includes(lookLabel("gender")) ? `未选 · 缺「${lookLabel("gender")}」` : `锚点写作：${genderWord(gender)}`}
          </span>
        </div>
      </Field>

      <div className="grid grid-cols-2 gap-2">
        {FIELDS.map((f) => {
          const missing = gaps.includes(f.label);
          return (
            <div key={f.key} className={cn(f.wide ? "col-span-2" : "")}>
              <Field label={missing ? `${f.label}（必填）` : f.label}>
                <Input
                  value={draft[f.key]}
                  placeholder={f.ph}
                  title={missing ? `必填：${f.label}` : undefined}
                  className={cn("h-8 text-note", missing ? "ring-1 ring-amber-500/40" : "")}
                  onChange={(e) => setDraft((d) => ({ ...d, [f.key]: e.target.value }))}
                  onBlur={() => void commit({ [f.key]: draft[f.key] } as Partial<Look>)}
                />
              </Field>
            </div>
          );
        })}
      </div>

      {anchor ? (
        <div className="rounded border border-ink-800 bg-ink-950/50 px-2 py-1.5">
          <div className="text-micro text-ink-500">
            {gaps.length === 0 ? "IP 造型锚点（出图与生视频都会带这段）" : "锚点草稿（补齐 6 项必填后才会写成正式锚点）"}
          </div>
          <div className="mt-0.5 text-note leading-5 text-ink-300" data-look-anchor>
            {anchor}
          </div>
        </div>
      ) : null}
    </div>
  );
}
