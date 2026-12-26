import { Activity, Copy, DatabaseBackup, FolderOpen, HardDrive, Loader2, Plus, RotateCcw, Settings2, Trash2 } from "lucide-react";
import { Badge, Button, Card, EmptyState, Field, Input, Modal, SectionTitle, Select, toastSticky } from "../../../components/ui";
import { api, isTauri, type BackupResult, type ModelInfo, type ProviderConfig, type ProviderKind, type StorageInfo } from "../../../lib/api";
import { cn, fmtSize } from "../../../lib/utils";
import { KINDS, TIERS, WORKSTATIONS, VENDORS, blank, dirOf, healthOf, isLocalUrl, parseTestAt, testWhenText } from "../shared";
import type { SettingsApi } from "../useSettings";

/** 新增/编辑通道弹窗（原弹窗原样搬入） */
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
  list,
  kindLabel,
  modelChoicesOf,
  switchKind,
  save,
  test,
  probeInModal,
  fetchModels,
  } = s;

  return (
    <>
      <Modal
        open={!!editing}
        title={`${editing?.id ? "编辑" : "添加"}${kindLabel(editKind)}通道`}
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
        <div className="grid grid-cols-2 gap-2">
          <Field label="厂家" hint="选中后自动填好 Base URL 与该厂家此能力的首个模型；下面的模型可再换">
            <Select
              value=""
              onChange={(e) => {
                const v = VENDORS.find((x) => x.key === e.target.value);
                if (v) {
                  setEditing((s) => ({
                    ...(s ?? {}),
                    name: v.name,
                    base_url: v.base || String(s?.base_url ?? ""),
                    model: (v.models[editKind] ?? [])[0] ?? String(s?.model ?? ""),
                  }));
                }
              }}
            >
              <option value="">— 选择厂家 —</option>
              {VENDORS.map((v) => (
                <option key={v.key} value={v.key}>
                  {v.name}
                  {(v.models[editKind] ?? []).length > 0 ? `（${(v.models[editKind] ?? []).length} 个模型）` : ""}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label="类型"
            hint={
              editing?.id
                ? "已有通道的类型不可修改；要换类型请新建一条"
                : "决定这条通道落在哪个标签页，保存后自动跳转"
            }
          >
            {editing?.id ? (
              <Select value={editKind} disabled title="已有通道的类型不可修改">
                {KINDS.map((k) => (
                  <option key={k.key} value={k.key}>
                    {k.label}
                  </option>
                ))}
              </Select>
            ) : (
              <Select value={editKind} onChange={(e) => switchKind(e.target.value as ProviderKind)}>
                {KINDS.map((k) => (
                  <option key={k.key} value={k.key}>
                    {k.label}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>
        <Field label="通道名称">
          <Input value={String(editing?.name ?? "")} onChange={(e) => setEditing((s) => ({ ...(s ?? {}), name: e.target.value }))} />
        </Field>
        <Field label="Base URL" hint="填 https://api.xxx.com/v1 或本地 http://127.0.0.1:端口 均可">
          <Input value={String(editing?.base_url ?? "")} onChange={(e) => setEditing((s) => ({ ...(s ?? {}), base_url: e.target.value }))} placeholder="https://api.example.com/v1" />
        </Field>
        <Field label="API Key" hint="留空表示不修改；保存后仅存密文，界面回显尾号">
          <Input type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder={editing?.api_key_masked ? `已存 ${editing.api_key_masked}` : "sk-..."} />
        </Field>

        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" disabled={probing !== ""} onClick={() => void probeInModal()}>
            {probing === "test" ? <Loader2 size={13} className="animate-spin" /> : <Activity size={13} />} 测试连接
          </Button>
          <Button size="sm" variant="outline" disabled={probing !== ""} onClick={() => void fetchModels()}>
            {probing === "models" ? <Loader2 size={13} className="animate-spin" /> : <RotateCcw size={13} />} 获取模型
          </Button>
          <span className="text-micro text-ink-400">未保存也能测，验证通过再保存</span>
        </div>

        {probeMsg ? (
          <div className={cn("rounded px-2 py-1 text-micro", probeMsg.ok ? "bg-emerald-500/10 text-emerald-300" : "bg-red-500/10 text-red-300")}>
            {probeMsg.text}
          </div>
        ) : null}

        <Field label="模型" hint="先选厂家会自动带出候选；也可手填任意模型名">
          <div className="flex items-center gap-2">
            <Input
              className="flex-1"
              list="vendor-model-list"
              value={String(editing?.model ?? "")}
              onChange={(e) => setEditing((s) => ({ ...(s ?? {}), model: e.target.value }))}
              placeholder="模型 id，如 agnes-image-2.5-flash"
            />
            <datalist id="vendor-model-list">
              {modelChoicesOf(editKind).map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
            <Button
              size="sm"
              variant="ghost"
              title="按名称匹配厂家并回填 Base URL（模型已填时也能用）"
              onClick={() => {
                const name = String(editing?.name ?? "").trim();
                const m = String(editing?.model ?? "").trim();
                const v =
                  VENDORS.find((x) => x.name === name) ??
                  VENDORS.find((x) => m && Object.values(x.models).flat().includes(m));
                if (v) {
                  setEditing((s) => ({
                    ...(s ?? {}),
                    name: name || v.name,
                    base_url: String(s?.base_url ?? "").trim() || v.base,
                  }));
                  toastSticky({ text: `已按「${v.name}」补上 Base URL`, tone: "ok" });
                } else {
                  toastSticky({ text: "没匹配到厂家，请手动填 Base URL", tone: "err" });
                }
              }}
            >
              匹配厂家
            </Button>
          </div>
        </Field>

        {modelList.length > 0 ? (
          <div className="max-h-[144px] overflow-y-auto rounded p-1 bg-ink-850">
            <div className="flex flex-wrap gap-2">
              {modelList.map((m) => (
                <button
                  key={m.id}
                  onClick={() => setEditing((s) => ({ ...(s ?? {}), model: m.id }))}
                  className={cn(
                    "f2-focus rounded px-1 py-1 text-left text-micro transition-colors",
                    String(editing?.model ?? "") === m.id ? "bg-ember-500/20 text-ember-300" : "bg-ink-900/60 text-ink-300 hover:bg-ink-800",
                  )}
                  title={m.owned_by || m.id}
                >
                  {m.id}
                </button>
              ))}
            </div>
          </div>
        ) : null}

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
          启用该通道
        </label>
      </Modal>
    </>
  );
}
