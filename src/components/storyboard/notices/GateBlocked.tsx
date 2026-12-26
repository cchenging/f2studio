/** 角色门禁缺口：哪些镜头缺什么、缺失参考图从哪补、锚点提示词就地编辑。 */
import { ChevronDown, ChevronUp, ImageIcon, Pencil, UserPlus } from "lucide-react";
import { Button, Textarea } from "../../ui";
import { ACTIONS } from "../../../lib/actions";
import { groupHealth, pickHealthItems, type HealthItem } from "../../../lib/health/report";
import { ReasonChip } from "../../health/UnavailableReason";

export function GateBlocked({
  shots,
  gate,
  gateBlocked,
  gateOpen,
  setGateOpen,
  gateAnchorEdit,
  setGateAnchorEdit,
  saveGateAnchor,
  openCastForCharacter,
  missingName,
  unboundCount,
  shotsNoCasting,
  unreadyDetail,
  unreadyNames,
  openRebind,
  healthItems,
}: {
  shots: any;
  gate: any;
  gateBlocked: any;
  gateOpen: any;
  setGateOpen: any;
  gateAnchorEdit: any;
  setGateAnchorEdit: any;
  saveGateAnchor: any;
  openCastForCharacter: any;
  missingName: any;
  unboundCount: any;
  shotsNoCasting: any;
  unreadyDetail: any;
  unreadyNames: any;
  openRebind: any;
  /** 本集统一体检清单（lib/health/report.ts）：门禁区只展示与角色有关的三个词 */
  healthItems?: HealthItem[];
}) {
  // G-14：门禁缺口的状态词只从体检清单取，点词展开全站同一个「不可用原因」解释面板
  const gateReasons = groupHealth(pickHealthItems(healthItems ?? [], ["unbound", "no_ref", "draft_image"]));
  return (
    <>
  {gateBlocked ? (
    <div className="rounded-md border border-amber-900/70 bg-amber-950/25 px-3 py-2 text-note leading-5 text-amber-300">
      <div className="flex flex-wrap items-start gap-2">
        <span className="min-w-0 flex-1">
          角色未就绪 {unreadyNames.length} 个，本集有 {shotsNoCasting} 个镜头受影响，跨镜一致性无法保证。
          展开清单可以就地补：缺提示词就补提示词，缺参考图就在本页点「{ACTIONS.cast.label}」补上，不用再跳资产页。
          <span className="block text-amber-400/80">
            未就绪：{unreadyDetail.slice(0, 6).join("、")}
            {unreadyDetail.length > 6 ? ` 等 ${unreadyDetail.length} 个` : ""}
          </span>
          {gateReasons.length > 0 ? (
            <span className="mt-1 flex flex-wrap items-center gap-1.5">
              {gateReasons.map((g) => (
                <ReasonChip
                  key={g.code}
                  code={g.code}
                  items={g.items}
                  label={`${g.word} ${g.count}`}
                  className="px-1.5 py-0.5"
                />
              ))}
              <span className="text-micro text-amber-500/70">点词看原因与修复动作</span>
            </span>
          ) : null}
        </span>
        <Button
          size="sm"
          variant="ghost"
          className="shrink-0"
          onClick={() => setGateOpen((v: any) => !v)}
          title={gateOpen ? "收起缺口清单" : "展开成可操作清单：每个角色缺什么、就地补什么"}
        >
          {gateOpen ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
          {gateOpen ? "收起清单" : "展开清单"}
        </Button>
      </div>

      {gateOpen && gate ? (
        <div className="mt-2 space-y-1 border-t border-amber-900/50 pt-2">
          {gate.characters.filter((c: any) => !c.ready).length === 0 ? (
            <div className="text-amber-400/80">清单里的角色都已经就绪了。</div>
          ) : (
            gate.characters
              .filter((c: any) => !c.ready)
              .map((c: any) => {
                const miss = (c.missing ?? []).map(missingName).join("、") || "—";
                const needAnchor = (c.missing ?? []).includes("prompt");
                const needCasting = (c.missing ?? []).includes("casting");
                return (
                  <div
                    key={c.id}
                    className="flex flex-wrap items-center gap-2 rounded border border-amber-900/40 bg-amber-950/20 px-2 py-1"
                  >
                    <span className="min-w-0 flex-1 truncate text-amber-200">
                      {c.name || c.id}
                      <span className="ml-2 text-amber-400/80">缺 {miss}</span>
                      <span className="ml-2 text-amber-500/70">
                        {Number(c.photo_count ?? 0)} 张照片
                      </span>
                    </span>
                    {needAnchor ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="shrink-0"
                        onClick={() =>
                          setGateAnchorEdit({ id: String(c.id), name: String(c.name ?? ""), text: "" })
                        }
                        title="就地填写提示词（写 character.sheet_prompt，与资产页同一字段）"
                      >
                        <Pencil size={12} /> 补提示词
                      </Button>
                    ) : null}
                    {needCasting ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="shrink-0"
                        onClick={() => openCastForCharacter(String(c.id))}
                        title="打开用到该角色的镜头定妆抽屉：出三视图 / 选图 / 设为参考图"
                      >
                        <ImageIcon size={12} /> {ACTIONS.cast.label}
                      </Button>
                    ) : null}
                  </div>
                );
              })
          )}

          {gateAnchorEdit ? (
            <div className="rounded border border-ink-700 bg-ink-950/50 px-2 py-1.5">
              <div className="mb-1 text-micro text-ink-300">
                补提示词 · {gateAnchorEdit.name || gateAnchorEdit.id}
                <span className="ml-2 text-ink-500">写进 character.sheet_prompt（提示词原句会逐字进提示词）</span>
              </div>
              <Textarea
                rows={2}
                value={gateAnchorEdit.text}
                placeholder="例：林渡，二十七八岁男性，窄长脸，单眼皮，眉骨高，短发略乱，常穿深灰立领外套。"
                onChange={(e) => setGateAnchorEdit((s: any) => (s ? { ...s, text: e.target.value } : s))}
              />
              <div className="mt-1 flex items-center gap-2">
                <Button size="sm" variant="primary" onClick={() => void saveGateAnchor()}>
                  保存提示词
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setGateAnchorEdit(null)}>
                  取消
                </Button>
              </div>
            </div>
          ) : null}

          {gate.unbound_shots.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2 rounded border border-amber-900/40 bg-amber-950/20 px-2 py-1">
              <span className="min-w-0 flex-1 text-amber-200">
                未绑定角色的镜头：第 {gate.unbound_shots.slice(0, 12).join("、")} 镜
                {gate.unbound_shots.length > 12 ? ` 等 ${gate.unbound_shots.length} 个` : ""}
              </span>
              <Button size="sm" variant="ghost" className="shrink-0" onClick={openRebind} title="按角色名批量回填 character_ids">
                <UserPlus size={12} /> 按角色名回填
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  ) : gate && gate.characters.length === 0 ? (
    <div className="rounded-md border border-ink-800 bg-ink-950/40 px-3 py-2 text-note leading-5 text-ink-400">
      本集镜头还没有绑定任何角色（{unboundCount}/{shots.length} 个镜头无 character_ids），门禁无从判定。
      重新拆镜后会按角色名自动写入关联，届时这里才显示角色就绪状态。
    </div>
  ) : null}
    </>
  );
}
