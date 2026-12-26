/**
 * 镜头 → 资产（角色 / 道具 / 场景）的名字绑定纯函数层。
 *
 * 与 `characterBinding` 同一套匹配口径：只按名字匹配、长名优先、命中即遮蔽、
 * 同名只认第一个、空表返回空值。拆镜写入与历史回填必须共用这套规则，
 * 否则同一个镜头在两处会绑出不同结果。
 */
export interface NameEntry {
  name: string;
  id: string;
}

const MASK = "\u0001";

/** 建索引：名字与 id 去空白，同名只认第一个，按名字长度降序 */
export function buildNameIndex(rows: Array<{ id?: unknown; name?: unknown }>): NameEntry[] {
  const seen = new Map<string, string>();
  for (const r of rows ?? []) {
    const name = String(r?.name ?? "").trim();
    const id = String(r?.id ?? "").trim();
    if (!name || !id) continue;
    if (!seen.has(name)) seen.set(name, id);
  }
  return Array.from(seen.entries())
    .map(([name, id]) => ({ name, id }))
    .sort((a, b) => b.name.length - a.name.length || a.name.localeCompare(b.name));
}

/** 在文本里匹配名字，返回命中的 id 与名字 */
export function bindNames(text: string, index: NameEntry[]): { ids: string[]; names: string[] } {
  const ids: string[] = [];
  const names: string[] = [];
  let rest = String(text ?? "");
  if (!rest.trim() || index.length === 0) return { ids, names };
  for (const e of index) {
    if (!e.name || !rest.includes(e.name)) continue;
    rest = rest.split(e.name).join(MASK);
    if (!ids.includes(e.id)) {
      ids.push(e.id);
      names.push(e.name);
    }
  }
  return { ids, names };
}

/** 拆镜文本：用 scene / scene_note / description 三段参与场景匹配 */
export function bindSceneId(
  shot: { scene?: unknown; scene_note?: unknown; description?: unknown },
  index: NameEntry[],
): string {
  const text = `${String(shot?.scene ?? "")} ${String(shot?.scene_note ?? "")} ${String(shot?.description ?? "")}`;
  const hit = bindNames(text, index);
  return hit.ids[0] ?? "";
}

/** 拆镜文本：用 description / scene_note / 模型给出的 props 名单参与道具匹配 */
export function bindPropIds(
  shot: { description?: unknown; scene_note?: unknown; props?: unknown },
  index: NameEntry[],
): string {
  const declared = Array.isArray(shot?.props) ? shot.props.map((x) => String(x ?? "")).join(" ") : "";
  const text = `${declared} ${String(shot?.scene_note ?? "")} ${String(shot?.description ?? "")}`;
  const hit = bindNames(text, index);
  return JSON.stringify(hit.ids);
}
