import { loadMock, saveMock } from "../db";
import type { AssetView, ProviderConfig } from "../../api";

/** mock 分发占位：db/now/a/ensure 与原实现同口径，未命中返回 null 交给下一个 handler */
function ctxOf(args?: Record<string, unknown>) {
  const db = loadMock();
  const now = new Date().toISOString();
  const a = args ?? {};
  const ensure = (t: string) => (db[t] ??= []);
  return { db, now, a, ensure };
}

export function hitDb<T>(cmd: string, args?: Record<string, unknown>): Promise<T> | null {
  const { db, now, a, ensure } = ctxOf(args);

  if (cmd === "db_list") {
    const table = String(a.table);
    const parentKey = a.parent_key as string | undefined;
    const parentId = a.parent_id as string | undefined;
    let rows = ensure(table).slice();
    // G-04：项目列表默认不看回收站里的（口径同后端 db::list）
    if (table === "project") rows = rows.filter((r) => !String(r.deleted_at ?? "").trim());
    if (parentKey && parentId) {
      rows = rows.filter((r) => String(r[parentKey]) === String(parentId));
    }
    saveMock(db);
    return Promise.resolve(rows as unknown as T);
  }

  if (cmd === "db_upsert") {
    const table = String(a.table);
    const record = { ...(a.record as Record<string, unknown>) };
    const rows = ensure(table);
    const idx = rows.findIndex((r) => r.id === record.id);
    let saved: Record<string, unknown>;
    if (idx >= 0) {
      rows[idx] = { ...rows[idx], ...record, updated_at: now };
      saved = rows[idx];
    } else {
      saved = { ...record, id: record.id || `mock_${Date.now()}`, created_at: now, updated_at: now };
      rows.push(saved);
    }
    saveMock(db);
    // 返回落库后的整行（口径与后端 get_by_id 一致）：以前返回入参 record，
    // 新建行拿不到 id，调用方 `saved.id` 全是 undefined。
    return Promise.resolve(saved as unknown as T);
  }

  if (cmd === "glossary_get") {
    const pid = String(a.project_id ?? "");
    const row = db["project"]?.find((r) => r.id === pid);
    const raw = row?.glossary;
    if (typeof raw !== "string" || !raw.trim()) return Promise.resolve({} as unknown as T);
    try {
      const parsed = JSON.parse(raw);
      return Promise.resolve((parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {}) as T);
    } catch {
      return Promise.resolve({} as unknown as T);
    }
  }

  if (cmd === "glossary_set") {
    const pid = String(a.project_id ?? "");
    const g = a.glossary;
    if (!g || typeof g !== "object" || Array.isArray(g)) {
      return Promise.reject(new Error("项目词典必须是 JSON 对象"));
    }
    const rows = ensure("project");
    const row = rows.find((r) => r.id === pid);
    if (!row) return Promise.reject(new Error("项目不存在"));
    row.glossary = JSON.stringify(g);
    row.updated_at = now;
    saveMock(db);
    return Promise.resolve(g as T);
  }

  if (cmd === "db_delete") {
    const table = String(a.table);
    ensure(table);
    // G-04：通用删除只把项目挪进回收站，别的地方（镜头/集/资产）仍然真删
    if (table === "project") {
      const row = db[table].find((r) => r.id === String(a.id));
      if (!row || String(row.deleted_at ?? "").trim()) return Promise.resolve(false as unknown as T);
      row.deleted_at = now;
      row.updated_at = now;
      saveMock(db);
      return Promise.resolve(true as unknown as T);
    }
    db[table] = db[table].filter((r) => r.id !== String(a.id));
    saveMock(db);
    return Promise.resolve(true as unknown as T);
  }

  // G-04 回收站三个入口：口径同 projects.rs
  if (cmd === "project_trash_list") {
    const rows = ensure("project")
      .filter((r) => String(r.deleted_at ?? "").trim())
      .sort(
        (x, y) =>
          String(y.deleted_at ?? "").localeCompare(String(x.deleted_at ?? "")) ||
          String(y.updated_at ?? "").localeCompare(String(x.updated_at ?? "")),
      );
    return Promise.resolve(rows as unknown as T);
  }

  if (cmd === "project_soft_delete") {
    const row = ensure("project").find((r) => r.id === String(a.id));
    if (!row || String(row.deleted_at ?? "").trim()) return Promise.resolve(false as unknown as T);
    row.deleted_at = now;
    row.updated_at = now;
    saveMock(db);
    return Promise.resolve(true as unknown as T);
  }

  if (cmd === "project_restore") {
    const row = ensure("project").find((r) => r.id === String(a.id));
    if (!row) return Promise.reject(new Error("mock：项目不存在，可能已被永久删除"));
    row.deleted_at = "";
    row.updated_at = now;
    saveMock(db);
    return Promise.resolve(true as unknown as T);
  }

  if (cmd === "project_purge") {
    const project = ensure("project").find((r) => r.id === String(a.id));
    if (!project) return Promise.reject(new Error("mock：项目不存在，可能已被永久删除"));
    if (!String(project.deleted_at ?? "").trim()) {
      return Promise.reject(new Error("mock：这个项目还在用（不在回收站里）：先移入回收站，再永久删除"));
    }
    const pid = String(a.id);
    const epIds = ensure("episode")
      .filter((e) => String(e.project_id) === pid)
      .map((e) => String(e.id));
    const shotIds = ensure("shot")
      .filter((s) => epIds.includes(String(s.episode_id)))
      .map((s) => String(s.id));
    const deleted: [string, number][] = [];
    const drop = (table: string, keep: (r: Record<string, unknown>) => boolean) => {
      const before = db[table].length;
      db[table] = db[table].filter(keep);
      if (before !== db[table].length) deleted.push([table, before - db[table].length]);
    };
    drop("shot", (r) => !shotIds.includes(String(r.id)));
    drop("episode", (r) => String(r.project_id) !== pid);
    for (const t of ["character", "prop", "scene", "asset_photos", "job", "task"]) {
      if (!db[t]) continue;
      drop(t, (r) => String(r.project_id ?? "") !== pid);
    }
    drop("project", (r) => String(r.id) !== pid);
    saveMock(db);
    return Promise.resolve({ ok: true, id: pid, deleted } as unknown as T);
  }

  // P6-1：资产列表附带就绪状态（口径与后端 assets.rs::readiness 一致）
  if (cmd === "asset_list") {
    const table = String(a.table);
    const pid = a.project_id ? String(a.project_id) : "";
    const photos = ensure("asset_photos");
    const rows = ensure(table)
      .filter((r) => !pid || String(r.project_id) === pid)
      .map((r) => {
        const mine = photos.filter(
          (p) =>
            String(p.asset_type ?? "") === table &&
            String(p.asset_id ?? "") === String(r.id) &&
            !String(p.deleted_at ?? "").trim(),
        );
        const legacy = String(r.ref_images ?? "")
          .split(/[;\n]/)
          .map((s) => s.trim())
          .filter(Boolean);
        const photo_count = mine.length || legacy.length;
        const casting_adopted = mine.length
          ? mine.some((p) => Number(p.adopted ?? 0) === 1)
          : !!String(r.casting_ref ?? "").trim();
        const adopted_path = mine.find((p) => Number(p.adopted ?? 0) === 1)?.path ?? (mine.length ? "" : String(r.casting_ref ?? ""));
        const prompt_ready = !!String(r.sheet_prompt ?? "").trim() || !!String(r.appearance ?? "").trim();
        const missing = [...(prompt_ready ? [] : ["prompt"]), ...(casting_adopted ? [] : ["casting"])];
        return {
          ...r,
          prompt_ready,
          casting_adopted,
          photo_count,
          ready: prompt_ready && casting_adopted,
          adopted_path: String(adopted_path ?? ""),
          missing,
        };
      });
    saveMock(db);
    return Promise.resolve(rows as unknown as T);
  }

  // P6-1 分镜门禁：口径与后端 assets.rs::episode_readiness 一致
  if (cmd === "episode_asset_readiness") {
    const eid = String(a.episode_id ?? "");
    const shots = ensure("shot").filter(
      (r) => String(r.episode_id ?? "") === eid && !String(r.deleted_at ?? "").trim(),
    );
    const photos = ensure("asset_photos");
    const used: string[] = [];
    const unbound: number[] = [];
    for (const sh of shots) {
      let ids: string[] = [];
      try {
        const v = JSON.parse(String(sh.character_ids ?? "[]"));
        ids = Array.isArray(v) ? v.map((x) => String(x)) : [];
      } catch {
        ids = [];
      }
      const clean = ids.filter((x) => x.trim().length > 0);
      if (clean.length === 0) unbound.push(Number(sh.index_no ?? 0));
      for (const id of clean) if (!used.includes(id)) used.push(id);
    }
    const characters = used.map((id) => {
      const ch = ensure("character").find((r) => String(r.id) === id);
      if (!ch) return { id, name: "", ready: false, missing: ["prompt", "casting"] };
      const mine = photos.filter(
        (p) =>
          String(p.asset_type ?? "") === "character" &&
          String(p.asset_id ?? "") === id &&
          !String(p.deleted_at ?? "").trim(),
      );
      const prompt_ready = !!String(ch.sheet_prompt ?? "").trim() || !!String(ch.appearance ?? "").trim();
      const casting_adopted = mine.length
        ? mine.some((p) => Number(p.adopted ?? 0) === 1)
        : !!String(ch.casting_ref ?? "").trim();
      const missing = [...(prompt_ready ? [] : ["prompt"]), ...(casting_adopted ? [] : ["casting"])];
      return {
        id,
        name: String(ch.name ?? ""),
        prompt_ready,
        casting_adopted,
        photo_count: mine.length,
        ready: prompt_ready && casting_adopted,
        adopted_path: mine.find((p) => Number(p.adopted ?? 0) === 1)?.path ?? "",
        missing,
      };
    });
    const not_ready = characters.filter((c) => !c.ready).map((c) => c.name || c.id);
    return Promise.resolve({
      ok: true,
      episode_id: eid,
      project_id: String(shots[0]?.project_id ?? ""),
      shot_count: shots.length,
      characters,
      not_ready,
      unbound_shots: unbound,
      blocked: not_ready.length > 0,
    } as unknown as T);
  }

  if (cmd === "asset_photos") {
    const rows = ensure("asset_photos").filter(
      (p) =>
        String(p.asset_type ?? "") === String(a.asset_type) &&
        String(p.asset_id ?? "") === String(a.asset_id) &&
        !String(p.deleted_at ?? "").trim(),
    );
    return Promise.resolve(rows as unknown as T);
  }

  // P6-3：设为参考图（同资产只留一张 adopted）
  if (cmd === "asset_photo_adopt") {
    const table = String(a.asset_type);
    const aid = String(a.asset_id);
    const rows = ensure("asset_photos");
    let photo = a.photo_id
      ? rows.find((p) => p.id === String(a.photo_id))
      : rows.find(
          (p) =>
            String(p.asset_type ?? "") === table &&
            String(p.asset_id ?? "") === aid &&
            String(p.path ?? "") === String(a.path ?? "") &&
            !String(p.deleted_at ?? "").trim(),
        );
    let created = false;
    if (!photo && a.path) {
      photo = {
        id: `ap_mock_${Date.now()}`,
        asset_type: table,
        asset_id: aid,
        name: "参考图",
        path: String(a.path),
        adopted: 0,
        source: "gen",
        created_at: now,
        updated_at: now,
      };
      rows.push(photo);
      created = true;
    }
    if (!photo) return Promise.reject(new Error("照片不存在，可能已删除"));
    for (const p of rows) {
      if (String(p.asset_type ?? "") === table && String(p.asset_id ?? "") === aid) {
        p.adopted = p.id === photo.id ? 1 : 0;
        p.updated_at = now;
      }
    }
    saveMock(db);
    return Promise.resolve({
      ok: true,
      photo: { ...photo, adopted: 1 },
      adopted_path: String(photo.path ?? ""),
      created,
    } as unknown as T);
  }

  // C-06 / O-08：打开工程包（mock 只造一个项目 + 一集，路径按 mock 根目录拼）
  if (cmd === "project_import_movable") {
    const dir = String(a.path ?? "").trim();
    if (!dir) return Promise.reject(new Error("mock：没给工程包路径"));
    const title = `导入的工程（${dir.split(/[\\/]/).filter(Boolean).pop() ?? "工程包"}）`;
    const pid = `mock_imp_${Date.now()}`;
    ensure("project").push({
      id: pid,
      title,
      status: "draft",
      created_at: now,
      updated_at: now,
      deleted_at: null,
    });
    ensure("episode").push({
      id: `${pid}_ep1`,
      project_id: pid,
      index_no: 1,
      title: "第 1 集",
      status: "draft",
      created_at: now,
      updated_at: now,
    });
    saveMock(db);
    return Promise.resolve({
      ok: true,
      projects: [title],
      tables: [
        { table: "project", copied: 1, skipped: 0 },
        { table: "episode", copied: 1, skipped: 0 },
      ],
      copied: 2,
      skipped: 0,
      root: "mock-root/",
      dir,
      files: { copied: 0, skipped: 0, assets_copied: 0, exports_copied: 0 },
      message: `已打开工程包：还原 1 个项目（${title}）。浏览器预览模式下不搬素材文件，请在桌面版导入。`,
    } as unknown as T);
  }

  return null;
}
