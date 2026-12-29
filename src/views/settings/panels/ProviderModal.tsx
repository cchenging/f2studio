import { useEffect, useMemo, useState } from "react";
import { Activity, Check, ChevronDown, ChevronRight, Loader2, RotateCcw } from "lucide-react";
import { Button, Field, Input, Modal, Select } from "../../../components/ui";
import type { ProviderConfig, ProviderKind } from "../../../lib/api";
import { cn } from "../../../lib/utils";
import { KINDS, VENDORS } from "../shared";
import type { SettingsApi } from "../useSettings";

/** 从弹窗内容反推当前选中的厂家：名字一致，或 Base URL 同域（带不带 /v1 都认）。 */
function matchVendorKey(editing: Partial<ProviderConfig> | null): string {
  if (!editing) return "";
  const name = String(editing.name ?? "").trim();
  const byName = VENDORS.find((v) => v.name === name);
  if (byName) return byName.key;
  const host = (u: string) => {
    const m = /^https?:\/\/([^/]+)/.exec(u.trim().toLowerCase());
    return m ? m[1] : "";
  };
  const h = host(String(editing.base_url ?? ""));
  if (h) {
    const byHost = VENDORS.find((v) => v.base && host(v.base) === h);
    if (byHost) return byHost.key;
  }
  // 名字/域名都对不上（本地服务、中转站、自建网关）→ 归到「自定义 / 其他中转」，别显示成没选
  return editing.id || name || String(editing.base_url ?? "").trim() ? "custom" : "";
}

/**
 * 新增/编辑模型配置弹窗（2026-12-28 重排）：
 *   ① 选厂家（选中值能显示了）→ 自动填名称/Base URL/首个模型
 *   ② 连接：Base URL / API Key + 测试连接 + 获取模型（从接口拉可用模型列表）
 *   ③ 模型：可点选列表（拉到的 / 厂家预设）+ 手填
 *   ④ 高级设置默认折叠：并发 / 超时 / 优先级 / 单价 / 启用
 */
export function ProviderModal({ s }: { s: SettingsApi }) {
  const {
    editKind,
    editing,
    setEditing,
    apiKey,
    setApiKey,
    busy,
    probing,
    probeMsg,
    modelList,
    kindLabel,
    switchKind,
    save,
    probeInModal,
    fetchModels,
  } = s;

  const [advOpen, setAdvOpen] = useState(false);
  // 每次打开弹窗，高级区先收起来（编辑已有配置时默认展开，方便看价格/并发）
  const openKey = editing ? (editing.id ?? "__new__") : "";
  useEffect(() => {
    if (openKey) setAdvOpen(!!editing?.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openKey]);

  const vendorKey = useMemo(() => matchVendorKey(editing), [editing]);
  const vendor = VENDORS.find((v) => v.key === vendorKey);
  const presetModels = vendor ? (vendor.models[editKind] ?? []) : [];
  const currentModel = String(editing?.model ?? "");
  const pickList = modelList.length > 0 ? modelList.map((m) => ({ id: m.id, note: m.owned_by || "" })) : presetModels.map((id) => ({ id, note: "" }));
  const listFromApi = modelList.length > 0;

  const pickVendor = (key: string) => {
    const v = VENDORS.find((x) => x.key === key);
    if (!v) return;
    setEditing((cur) => ({
      ...(cur ?? {}),
      name: v.name,
      base_url: v.base || String(cur?.base_url ?? ""),
      model: (v.models[editKind] ?? [])[0] ?? "",
    }));
  };

  /** 新建时切换类型：已选的厂家别丢，模型换成该厂家新类型的首个模型 */
  const changeKind = (k: ProviderKind) => {
    const v = VENDORS.find((x) => x.key === vendorKey);
    switchKind(k);
    if (v) {
      setEditing((cur) => ({
        ...(cur ?? {}),
        name: v.name,
        base_url: v.base || String(cur?.base_url ?? ""),
        model: (v.models[k] ?? [])[0] ?? "",
      }));
    }
  };

  return (
    <>
      <Modal
        open={!!editing}
        title={`${editing?.id ? "编辑" : "添加"}${kindLabel(editKind)}模型`}
        onClose={() => setEditing(null)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setEditing(null)}>
              取消
            </Button>
            <Button variant="primary" disabled={busy} onClick={() => void save()}>
              {busy ? "保存中…" : "保存"}
            </Button>
          </>
        }
      >
        {/* ① 厂家 + 类型 */}
        <div className="grid grid-cols-2 gap-2">
          <Field label="厂家">
            <Select value={vendorKey} onChange={(e) => pickVendor(e.target.value)}>
              <option value="">— 选择厂家 —</option>
              {VENDORS.map((v) => (
                <option key={v.key} value={v.key}>
                  {v.name}
                  {(v.models[editKind] ?? []).length > 0 ? ` · ${(v.models[editKind] ?? []).length} 个模型` : ""}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="类型">
            {editing?.id ? (
              <Select value={editKind} disabled title="已有配置的类型不可修改；要换类型请新建一条">
                {KINDS.map((k) => (
                  <option key={k.key} value={k.key}>
                    {k.label}
                  </option>
                ))}
              </Select>
            ) : (
              <Select value={editKind} onChange={(e) => changeKind(e.target.value as ProviderKind)}>
                {KINDS.map((k) => (
                  <option key={k.key} value={k.key}>
                    {k.label}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>

        {/* ② 连接 */}
        <Field label="服务名称">
          <Input value={String(editing?.name ?? "")} onChange={(e) => setEditing((s) => ({ ...(s ?? {}), name: e.target.value }))} placeholder="给这个服务起个名字" />
        </Field>
        <Field label="Base URL">
          <Input value={String(editing?.base_url ?? "")} onChange={(e) => setEditing((s) => ({ ...(s ?? {}), base_url: e.target.value }))} placeholder="https://api.example.com/v1" />
        </Field>
        <Field label="API Key">
          <Input type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder={editing?.api_key_masked ? `已存 ${editing.api_key_masked}（留空不改）` : "sk-..."} />
        </Field>

        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" disabled={probing !== ""} onClick={() => void probeInModal()} title="用上面的 Base URL 与 Key 发一次探测请求">
            {probing === "test" ? <Loader2 size={13} className="animate-spin" /> : <Activity size={13} />} 测试连接
          </Button>
          <Button size="sm" variant="outline" disabled={probing !== ""} onClick={() => void fetchModels()} title="从该地址拉取可用模型列表，点选即可回填">
            {probing === "models" ? <Loader2 size={13} className="animate-spin" /> : <RotateCcw size={13} />} 获取模型列表
          </Button>
          <span className="text-micro text-ink-500">没保存也能测、能拉</span>
        </div>

        {probeMsg ? (
          <div className={cn("rounded px-2 py-1 text-micro", probeMsg.ok ? "bg-emerald-500/10 text-emerald-300" : "bg-red-500/10 text-red-300")}>
            {probeMsg.text}
          </div>
        ) : null}

        {/* ③ 模型：能点选就点选，选不到再手填 */}
        <div className="space-y-1.5">
          <div className="flex items-center gap-2">
            <span className="text-micro font-medium text-ink-300">模型</span>
            {listFromApi ? (
              <span className="text-micro text-ink-500">从接口取到 {modelList.length} 个，点一下选中</span>
            ) : presetModels.length > 0 ? (
              <span className="text-micro text-ink-500">该厂家常用模型，也可点「获取模型列表」拉全部</span>
            ) : (
              <span className="text-micro text-ink-500">点「获取模型列表」拉取，或在下面手填</span>
            )}
          </div>
          {pickList.length > 0 ? (
            <div className="flex max-h-[168px] flex-wrap gap-1.5 overflow-y-auto rounded-md bg-ink-950/60 p-2">
              {pickList.map((m) => {
                const on = currentModel === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    title={m.note || m.id}
                    onClick={() => setEditing((s) => ({ ...(s ?? {}), model: m.id }))}
                    className={cn(
                      "f2-focus inline-flex items-center gap-1 rounded px-1.5 py-1 text-left text-micro transition-colors",
                      on ? "bg-ember-500/20 text-ember-300 ring-1 ring-ember-500/40" : "bg-ink-850 text-ink-300 hover:bg-ink-800",
                    )}
                  >
                    {on ? <Check size={12} /> : null}
                    <span className="font-mono">{m.id}</span>
                  </button>
                );
              })}
            </div>
          ) : null}
          <Input
            value={currentModel}
            onChange={(e) => setEditing((s) => ({ ...(s ?? {}), model: e.target.value }))}
            placeholder="模型 id，如 agnes-image-2.5-flash"
          />
        </div>

        {/* ④ 高级设置：折叠，避免弹窗看着乱 */}
        <div className="rounded-md border border-ink-800/70">
          <button
            type="button"
            className="f2-focus flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-micro text-ink-300 hover:bg-ink-850"
            aria-expanded={advOpen}
            onClick={() => setAdvOpen((v) => !v)}
          >
            {advOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            <span>高级设置</span>
            <span className="text-ink-500">并发 / 超时 / 优先级 / 单价 / 启用</span>
          </button>
          {advOpen ? (
            <div className="space-y-3 px-2 pb-2 pt-1">
              <div className="grid grid-cols-3 gap-2">
                <Field label="并发上限">
                  <Input type="number" min={1} value={Number(editing?.concurrency ?? 2)} onChange={(e) => setEditing((s) => ({ ...(s ?? {}), concurrency: Number(e.target.value) }))} />
                </Field>
                <Field label="超时(秒)">
                  <Input type="number" min={5} value={Number(editing?.timeout_sec ?? 120)} onChange={(e) => setEditing((s) => ({ ...(s ?? {}), timeout_sec: Number(e.target.value) }))} />
                </Field>
                <Field label="优先级">
                  <Input type="number" min={1} value={Number(editing?.priority ?? 10)} onChange={(e) => setEditing((s) => ({ ...(s ?? {}), priority: Number(e.target.value) }))} />
                </Field>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Field label="单价（元/千次·入）">
                  <Input type="number" step={0.001} value={Number(editing?.price_in ?? 0)} onChange={(e) => setEditing((s) => ({ ...(s ?? {}), price_in: Number(e.target.value) }))} />
                </Field>
                <Field label="单价（元/千次·出）">
                  <Input type="number" step={0.001} value={Number(editing?.price_out ?? 0)} onChange={(e) => setEditing((s) => ({ ...(s ?? {}), price_out: Number(e.target.value) }))} />
                </Field>
              </div>
              <label className="flex items-center gap-2 text-micro text-ink-300">
                <input type="checkbox" checked={Number(editing?.enabled ?? 1) !== 0} onChange={(e) => setEditing((s) => ({ ...(s ?? {}), enabled: e.target.checked ? 1 : 0 }))} className="accent-ember-500" />
                启用这个模型
              </label>
            </div>
          ) : null}
        </div>
      </Modal>
    </>
  );
}
