/** 美术组新增表单：类型 / 名称 / 特征描述 / 提示词（从 AssetsView 抽出，逻辑零改动）。 */
import { Button, Field, Input, Modal, Textarea } from "../../../components/ui";
import type { Kind } from "../shared";
import type { AssetsPage } from "../useAssetsPage";

export function AssetCreateModal({ p }: { p: AssetsPage }) {
  const { createOpen, setCreateOpen, newKind, setNewKind, newName, setNewName, newDesc, setNewDesc, newPrompt, setNewPrompt, creating, rows, submitCreate } = p;

  return (
    <>
    {/* 新增资产表单（对齐 aid asset-form-modal：类型 / 名称 / 特征描述 / 提示词） */}
    <Modal
      open={createOpen}
      title="新增资产"
      onClose={() => setCreateOpen(false)}
      size="md"
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={() => setCreateOpen(false)}>
            取消
          </Button>
          <Button variant="primary" size="sm" disabled={creating || !newName.trim()} onClick={() => void submitCreate()}>
            {creating ? "创建中…" : "创建"}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="资产类型">
          <div className="flex items-center gap-1">
            {(
              [
                { k: "location" as Kind, label: "场景" },
                { k: "prop" as Kind, label: "道具" },
              ] as const
            ).map((it) => {
              const active = newKind === it.k;
              return (
                <button
                  key={it.k}
                  type="button"
                  onClick={() => setNewKind(it.k)}
                  className={`f2-focus h-[34px] rounded-tag px-3 text-body transition-colors ${
                    active ? "bg-white/10 text-ink-100" : "text-ink-400 hover:bg-white/[0.06] hover:text-ink-200"
                  }`}
                >
                  {it.label}
                </button>
              );
            })}
          </div>
        </Field>
        <Field label="资产名称" hint="改名会同步到分镜提示词的提示词引用">
          <Input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder={newKind === "location" ? "如：废弃地铁站台" : "如：爷爷的旧怀表"}
            className="text-body"
          />
        </Field>
        <Field
          label={newKind === "location" ? "空间陈设" : "外观"}
          hint="写具体可见的东西：布局、材质、新旧、标志性物件"
        >
          <Textarea
            rows={3}
            value={newDesc}
            onChange={(e) => setNewDesc(e.target.value)}
            placeholder={newKind === "location" ? "站台尽头裂开的地砖，锈迹斑斑的闸机…" : "黄铜表壳磨得发亮，表盘有一道裂纹…"}
            className="text-body"
          />
        </Field>
        <Field label="生成提示词" hint="可留空：建好后在详情里用「用名称+设定生成」补齐">
          <Textarea
            rows={3}
            value={newPrompt}
            onChange={(e) => setNewPrompt(e.target.value)}
            placeholder="跨镜一致性的提示词，40–70 字"
            className="text-body"
          />
        </Field>
      </div>
    </Modal>
    </>
  );
}
