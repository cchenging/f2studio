/**
 * 左栏「图片生成设置」：图片服务/模型、添加参考图 0/16、比例、质量。
 * 全部与后端 asset_sheet_generate / asset_image_generate 的真实参数同源。
 */
import { Plus, Upload, X } from "lucide-react";
import { assetUrl, type ProviderConfig } from "../../../../lib/api";
import { Button, Card, Thumb } from "../../../../components/ui";
import {
  IMAGE_QUALITIES,
  IMAGE_RATIOS,
  MAX_REFERENCE_IMAGES,
  imageSizeOf,
  type CharacterGenSettings,
} from "../../imageSettings";

function checkedModelsOf(raw?: string | null): string[] {
  try {
    const v = JSON.parse(String(raw ?? ""));
    return Array.isArray(v) ? v.map((x) => String(x).trim()).filter(Boolean) : [];
  } catch {
    return [];
  }
}

export function ImageSettingsCard({
  settings,
  providers,
  refLimit,
  onUpdate,
  onOpenRefPicker,
  onUploadRef,
  onRemoveRef,
}: {
  settings: CharacterGenSettings;
  providers: ProviderConfig[];
  refLimit: number;
  onUpdate: (patch: Partial<CharacterGenSettings>) => void;
  onOpenRefPicker: () => void;
  onUploadRef: () => void;
  onRemoveRef: (path: string) => void;
}) {
  const channels = providers
    .filter((p) => String(p.kind) === "image" && Number(p.enabled ?? 0) !== 0)
    .sort((a, b) => Number(a.priority ?? 0) - Number(b.priority ?? 0));
  const active = channels.find((p) => p.id === settings.providerId) ?? channels[0] ?? null;
  const models = active ? checkedModelsOf(active.models_json) : [];
  const modelValue = settings.providerId && settings.providerId === active?.id ? settings.model : "";
  const selValue = active ? `${active.id}::${modelValue}` : "";
  const cap = Math.max(0, Math.min(MAX_REFERENCE_IMAGES, refLimit));
  const refCount = settings.refPaths.length;
  const isDefault = !settings.providerId;

  return (
    <Card className="space-y-2 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-body font-semibold text-ink-100">图片生成设置</span>
        <span className="text-micro text-ink-500">
          {imageSizeOf(settings.ratio, settings.quality)} · 参考图 {Math.min(refCount, cap)}/{cap}
        </span>
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <label className="space-y-1">
          <span className="block text-micro text-ink-400">图片服务 / 模型</span>
          <select
            aria-label="图片服务/模型"
            value={selValue}
            onChange={(e) => {
              const raw = e.target.value;
              if (!raw) {
                onUpdate({ providerId: "", model: "" });
                return;
              }
              const i = raw.indexOf("::");
              onUpdate({ providerId: i >= 0 ? raw.slice(0, i) : raw, model: i >= 0 ? raw.slice(i + 2) : "" });
            }}
            className="w-full rounded-ctl border border-ink-800 bg-ink-900 px-2 py-1 text-micro text-ink-200"
          >
            <option value="">自动（默认通道）</option>
            {channels.map((p) => (
              <optgroup key={p.id} label={p.name}>
                <option value={`${p.id}::`}>{p.name} · 默认模型（{p.model || "自动"}）</option>
                {models.filter((m) => m !== p.model).map((m) => (
                  <option key={m} value={`${p.id}::${m}`}>{p.name} · {m}</option>
                ))}
              </optgroup>
            ))}
          </select>
          <span className="block text-micro text-ink-500">
            {isDefault ? "当前：默认通道" : `当前：${active?.name ?? settings.providerId}${modelValue ? ` · ${modelValue}` : " · 默认模型"}`}
          </span>
        </label>

        <label className="space-y-1">
          <span className="block text-micro text-ink-400">比例</span>
          <select
            aria-label="出图比例"
            value={settings.ratio}
            onChange={(e) => onUpdate({ ratio: e.target.value as CharacterGenSettings["ratio"] })}
            className="w-full rounded-ctl border border-ink-800 bg-ink-900 px-2 py-1 text-micro text-ink-200"
          >
            {IMAGE_RATIOS.map((r) => (
              <option key={r.value} value={r.value}>{r.label}</option>
            ))}
          </select>
        </label>

        <label className="space-y-1">
          <span className="block text-micro text-ink-400">质量</span>
          <select
            aria-label="出图质量"
            value={settings.quality}
            onChange={(e) => onUpdate({ quality: e.target.value as CharacterGenSettings["quality"] })}
            className="w-full rounded-ctl border border-ink-800 bg-ink-900 px-2 py-1 text-micro text-ink-200"
          >
            {IMAGE_QUALITIES.map((q) => (
              <option key={q.value} value={q.value}>{q.label}</option>
            ))}
          </select>
        </label>
      </div>

      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-2 text-micro text-ink-400">
          <span>添加参考图 {refCount}/{MAX_REFERENCE_IMAGES}</span>
          <span className="text-ink-500">实际可用 {cap} 张{cap < MAX_REFERENCE_IMAGES ? "（当前通道能力已降级）" : ""}</span>
          <span className="min-w-4 flex-1" />
          <Button size="sm" variant="ghost" title="从资产库选参考图" onClick={onOpenRefPicker}>
            <Plus size={12} /> 资产库选
          </Button>
          <Button size="sm" variant="ghost" title="从本地上传参考图" onClick={onUploadRef}>
            <Upload size={12} /> 本地上传
          </Button>
        </div>
        <div className="flex gap-1.5 overflow-x-auto pb-1">
          {settings.refPaths.map((path, i) => {
            const src = assetUrl(path);
            return (
              <div key={`${path}-${i}`} className="relative w-[56px] shrink-0">
                <Thumb src={src} width={56} height={56} mockLabel={`参考 ${i + 1}`} />
                <button
                  type="button"
                  aria-label={`移除参考图 ${i + 1}`}
                  title="移除这张参考图"
                  className="absolute right-0 top-0 flex h-4 w-4 items-center justify-center rounded bg-ink-950/85 text-ink-100 hover:text-ember-400"
                  onClick={() => onRemoveRef(path)}
                >
                  <X size={10} />
                </button>
              </div>
            );
          })}
          {cap > 0 && refCount < cap ? (
            <button
              type="button"
              aria-label="添加参考图"
              title="从资产库选或本地上传参考图"
              onClick={onOpenRefPicker}
              className="flex h-[56px] w-[56px] shrink-0 items-center justify-center rounded border border-dashed border-ink-700 text-ink-400 hover:border-ember-400 hover:text-ember-300"
            >
              <Plus size={16} />
            </button>
          ) : null}
        </div>
      </div>
    </Card>
  );
}
