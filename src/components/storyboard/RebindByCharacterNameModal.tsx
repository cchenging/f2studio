import { Button, Modal } from "../ui";

/** 按角色名回填（从 StoryboardView 外提）：把镜头里已写的角色名匹配回角色表并回填 character_ids，可选是否覆盖脚本哈希。 */
export interface RebindByCharacterNameModalProps {
  rebind: any;
  rebindBusy: any;
  rebindWithHash: any;
  setRebind: any;
  setRebindWithHash: any;
  applyRebind: any;
  curHash: any;
}

export function RebindByCharacterNameModal(props: RebindByCharacterNameModalProps) {
  const {
    rebind,
    rebindBusy,
    rebindWithHash,
    setRebind,
    setRebindWithHash,
    applyRebind,
    curHash,
  } = props;

  return (
  <Modal
    open={!!rebind}
    size="lg"
    title="按角色名回填镜头角色关联"
    onClose={() => {
      if (!rebindBusy) setRebind(null);
    }}
    footer={
      <>
        <Button variant="ghost" disabled={rebindBusy} onClick={() => setRebind(null)}>
          取消
        </Button>
        <Button variant="primary" disabled={rebindBusy || !rebind || rebind.toWrite === 0} onClick={() => void applyRebind()}>
          {rebindBusy ? "写入中…" : `确认回填 ${rebind?.toWrite ?? 0} 个镜头`}
        </Button>
      </>
    }
  >
    {rebind ? (
      <div className="space-y-3 text-note leading-5 text-ink-300">
        <p className="text-ink-400">
          规则：取每镜「画面描述 + 台词」里出现的角色名，按名字长度优先匹配（长名先吃，短名不重复命中）。
          默认<span className="text-ink-200">只补空绑定</span>，已经有 character_ids 的镜头一律跳过，不覆盖人工改过的结果。
        </p>
        <div className="flex flex-wrap gap-x-4 gap-y-1 rounded-md border border-ink-800 bg-ink-950/40 px-3 py-2">
          <span>扫描镜头 {rebind.rows.length} 个</span>
          <span className="text-emerald-400">可回填 {rebind.toWrite} 个</span>
          <span className="text-ink-500">已绑定跳过 {rebind.already} 个</span>
          <span className={rebind.noMatch.length ? "text-amber-400" : "text-ink-500"}>文本未匹配 {rebind.noMatch.length} 个</span>
        </div>

        {rebind.noCharacters ? (
          <p className="rounded-tag border border-ink-700 bg-ink-850/40 px-3 py-2 text-ink-100">
            本项目还没有可用角色（角色表为空），无法按名字匹配。请先到「资产 · 角色」生成本集出场角色。
          </p>
        ) : null}

        {rebind.toWrite > 0 ? (
          <div className="max-h-64 overflow-auto rounded-md border border-ink-800">
            <table className="w-full text-micro">
              <thead className="sticky top-0 bg-ink-900 text-ink-400">
                <tr>
                  <th className="px-2 py-1 text-left font-normal">镜头</th>
                  <th className="px-2 py-1 text-left font-normal">命中角色</th>
                  <th className="px-2 py-1 text-left font-normal">写入结果</th>
                </tr>
              </thead>
              <tbody>
                {rebind.rows
                  .filter((r: any) => r.write)
                  .map((r: any) => (
                    <tr key={r.shot_id} className="border-t border-ink-850">
                      <td className="px-2 py-1 text-ink-400">第{r.index_no}镜</td>
                      <td className="px-2 py-1">{r.names.join("、")}</td>
                      <td className="px-2 py-1 font-mono text-micro text-ink-500">{r.ids.join(", ")}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        ) : null}

        {rebind.noMatch.length > 0 ? (
          <p className="text-amber-400/90">
            这些镜头文本里没出现任何角色名（{rebind.noMatch.length} 个：第
            {rebind.noMatch.slice(0, 12).join("、")}镜{rebind.noMatch.length > 12 ? " 等" : ""}）。
            分镜里若用别称或职业称呼（如「剑仙」「执法者」），需先把角色名改成与文本一致，或改镜头描述。
          </p>
        ) : null}

        <label className="flex items-start gap-2 rounded-md border border-ink-800 bg-ink-950/40 px-3 py-2">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={rebindWithHash}
            onChange={(e: any) => setRebindWithHash(e.target.checked)}
          />
          <span className="min-w-0 flex-1">
            同时补写镜头正文指纹（`source_script_hash` = 本集 `script_hash`），让这些镜头不再显示「分镜已过期」。
            <span className="block text-micro text-ink-500">
              本集正文指纹：{curHash ? curHash.slice(0, 12) : "（还没有）"}
              {curHash ? "" : " —— 保存一次正文，或本回填会按当前正文补算后写入"}
            </span>
          </span>
        </label>

        <p className="text-micro text-ink-500">
          回填只改角色关联与指纹，不动画面、提示词、产物；写库前建议先备份（设置页或 `VACUUM INTO`）。
        </p>
      </div>
    ) : null}
  </Modal>
  );
}
