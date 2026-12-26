/**
 * T0-3 验收脚本（只读）：拿真实库里的 15 镜跑一遍 dry-run，证明
 *   1) 纯函数算差异前后，库内每一行的 updated_at 完全不变；
 *   2) 用「同一份方案」对比自己时 identical=true、total=0（不会误报变更）。
 *
 * 用法：node scripts/verify_t03_dryrun.mjs
 * 只读：打开时用 readOnly，绝不写库。
 */
import { DatabaseSync } from "node:sqlite";
import { execSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const dbPath = path.join(root, "src-tauri", "target", "debug", "data", "project.db");

const outDir = path.join(root, "temp");
fs.mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, "shotRebuild_verify.cjs");
execSync(`npx esbuild src/lib/shotRebuild.ts --format=cjs --platform=node --outfile="${outFile}"`, {
  cwd: root,
  stdio: "pipe",
});
const require = createRequire(import.meta.url);
const { diffShotRebuild } = require(outFile);

const db = new DatabaseSync(dbPath, { readOnly: true });

/** 库内快照：id + updated_at（这列若被改动就说明写库了） */
function snapshot() {
  const rows = db.prepare("SELECT id, index_no, updated_at FROM shot ORDER BY index_no").all();
  return new Map(rows.map((r) => [String(r.id), String(r.updated_at ?? "")]));
}
const before = snapshot();
console.log(`镜头行数：${before.size}`);

/** 读全部镜头字段，喂给纯函数 */
const cols = db.prepare("PRAGMA table_info(shot)").all().map((c) => String(c.name));
const shots = db
  .prepare(
    `SELECT ${cols.map((c) => `"${c}"`).join(",")} FROM shot WHERE deleted_at IS NULL ORDER BY index_no`,
  )
  .all();

/** 把库里的镜头原样转成「新方案」形态（只取 diff 用到的字段） */
const asPreview = shots.map((s) => ({
  index_no: Number(s.index_no),
  description: String(s.description ?? ""),
  dialogue: String(s.dialogue ?? ""),
  shot_size: String(s.shot_size ?? ""),
  camera: String(s.camera ?? ""),
  camera_position: String(s.camera_position ?? ""),
  action: String(s.action ?? ""),
  emotion: String(s.emotion ?? ""),
  lighting: String(s.lighting ?? ""),
  scene_note: String(s.scene_note ?? ""),
  cast_state: String(s.cast_state ?? ""),
  prompt: String(s.prompt ?? ""),
  video_prompt: String(s.video_prompt ?? ""),
  duration_sec: s.duration_sec ?? undefined,
}));

const selfDiff = diffShotRebuild(shots, asPreview, false);
console.log(`自身对比：total=${selfDiff.total} identical=${selfDiff.identical}`);
if (!selfDiff.identical) {
  console.log("变更明细：", JSON.stringify(selfDiff.changed, null, 2));
}

/** 再造一个「改一句台词、删最后 2 镜、加 1 镜」的假方案，看差异报得对不对 */
const mutated = asPreview.slice(0, Math.max(0, asPreview.length - 2)).map((p, i) =>
  i === 0 ? { ...p, dialogue: `${p.dialogue}（改）` } : p,
);
mutated.push({
  index_no: (asPreview.at(-1)?.index_no ?? 0) + 1,
  description: "新增镜",
  dialogue: "",
  shot_size: "中景",
  camera: "固定",
  camera_position: "",
  action: "",
  emotion: "",
  lighting: "",
  scene_note: "",
  cast_state: "",
  prompt: "",
  video_prompt: "",
  duration_sec: 4,
});
const mutDiff = diffShotRebuild(shots, mutated, false);
console.log(
  `伪造方案：total=${mutDiff.total} 新增=${mutDiff.added.length} 删除=${mutDiff.removed.length} 变更镜=${mutDiff.changed.length}`,
);
console.log(`  产物迁移预览：保留 ${mutDiff.keptAssets.length} / 未对齐 ${mutDiff.unmountedAssets.length}`);

const after = snapshot();
const drifted = [...before.entries()].filter(([id, ts]) => after.get(id) !== ts);
if (drifted.length > 0) {
  console.error(`❌ 库被改动了 ${drifted.length} 行：`, drifted);
  process.exit(1);
}
if (after.size !== before.size) {
  console.error(`❌ 库行数变化：${before.size} → ${after.size}`);
  process.exit(1);
}
if (!selfDiff.identical) {
  console.error("❌ 同一份方案对比自身却报了差异：口径不一致");
  process.exit(1);
}
if (mutDiff.total !== 4) {
  // 1 处台词变更 + 2 个删除 + 1 个新增
  console.error(`❌ 伪造方案的差异条数应为 4，实际 ${mutDiff.total}`);
  process.exit(1);
}
console.log("✅ dry-run 未写库，差异口径正确");
