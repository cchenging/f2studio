// 剧组解析层单测（spec §6）：node --test scripts/tests/*.test.mjs
//
// 做法与 parse_plan.test.mjs 一致：没有前端测试框架，就用 node 内置 runner，
// 先把 src/lib/crew/parse.ts 用 esbuild 转成 cjs 再 require，零新增依赖、也不动生产代码。
// 「表外动作」「chips 合法性」两类拒绝用例只能读源码里的常量（actions.ts / runner.ts 会拉
// 起 api.ts 与 Tauri 通道，不适合在 node 里 require），因此这里按文本解析常量再断言。
import { test } from "node:test";
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const outDir = path.join(root, "temp");
fs.mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, "crew_parse_test.cjs");
execSync(`node node_modules/esbuild/bin/esbuild src/lib/crew/parse.ts --format=cjs --platform=node --outfile="${outFile}"`, {
  cwd: root,
  stdio: "pipe",
});
const require = createRequire(import.meta.url);
const { parseFast, worthLlm, cnNum } = require(outFile);

const readSrc = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

/** ACTIONS 目录里的全部 id（动作按域分在 actions/ 目录，每个动作都写着 `id: "xxx"`） */
const actionIds = () => {
  const dir = path.join(root, "src/lib/crew/actions");
  const files = fs.existsSync(dir)
    ? fs
        .readdirSync(dir)
        .filter((f) => f.endsWith(".ts"))
        .map((f) => path.join(dir, f))
    : [path.join(root, "src/lib/crew/actions.ts")];
  const ids = new Set();
  for (const f of files) {
    for (const m of fs.readFileSync(f, "utf8").matchAll(/id:\s*"([^"]+)"/g)) ids.add(m[1]);
  }
  return ids;
};

/** runner 里的 CHIP_CANDIDATES（chips 的唯一来源；动作目录已按域分到 runner/ 目录） */
const chipIds = () => {
  const dir = path.join(root, "src/lib/crew/runner");
  const files = fs.existsSync(dir)
    ? fs
        .readdirSync(dir)
        .filter((f) => f.endsWith(".ts"))
        .map((f) => path.join(dir, f))
    : [path.join(root, "src/lib/crew/runner.ts")];
  for (const f of files) {
    const m = fs.readFileSync(f, "utf8").match(/const CHIP_CANDIDATES\s*=\s*\[([\s\S]*?)\]/);
    if (m) return [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
  }
  assert.ok(false, "runner 里应能找到 CHIP_CANDIDATES");
};

/* ----------------------------- L1 七条正则 ----------------------------- */

test("规则1 全部重试 → task.retryAll，且不会被规则7「重试」抢走", () => {
  assert.equal(parseFast("全部重试").action, "task.retryAll");
  assert.equal(parseFast("都重试").action, "task.retryAll");
  // 反例：单个「重试」不归 retryAll
  assert.notEqual(parseFast("重试").action, "task.retryAll");
});

test("规则2 暂停/先停/stop → run.pause", () => {
  assert.equal(parseFast("暂停").action, "run.pause");
  assert.equal(parseFast("先停一下").action, "run.pause");
  assert.equal(parseFast("stop").action, "run.pause");
  // 反例：继续不是暂停
  assert.notEqual(parseFast("继续").action, "run.pause");
});

test("规则3 停止/别跑了/取消跑 → run.stop", () => {
  assert.equal(parseFast("停止").action, "run.stop");
  assert.equal(parseFast("别跑了").action, "run.stop");
  assert.equal(parseFast("取消跑").action, "run.stop");
  // 反例：暂停不是停止
  assert.notEqual(parseFast("暂停").action, "run.stop");
});

test("规则4 继续/接着跑/恢复 → run.resume", () => {
  assert.equal(parseFast("继续").action, "run.resume");
  assert.equal(parseFast("接着跑").action, "run.resume");
  assert.equal(parseFast("恢复").action, "run.resume");
  // 反例：停止不是继续
  assert.notEqual(parseFast("停止").action, "run.resume");
});

test("规则5 第 N 集 → episode.switch，中文数字也认", () => {
  assert.deepEqual(parseFast("第 3 集").args, { no: 3 });
  assert.deepEqual(parseFast("第三集").args, { no: 3 });
  // 「第十二集」：十位 + 个位
  assert.deepEqual(parseFast("第十二集").args, { no: 12 });
  assert.equal(cnNum("十二"), 12);
  assert.equal(cnNum("十"), 10);
  assert.equal(cnNum("9"), 9);
  // 反例：不是「第 N 集」的说法
  assert.equal(parseFast("第三季"), null);
});

test("规则6 重出这镜 / 这镜再来 → shot.regenerate", () => {
  assert.equal(parseFast("重出这镜").action, "shot.regenerate");
  assert.equal(parseFast("重出镜").action, "shot.regenerate");
  assert.equal(parseFast("这镜再来一张").action, "shot.regenerate");
  // 反例：没有「镜」的重出不算
  assert.equal(parseFast("重出江湖"), null);
});

test("规则7 重试/重来 → task.retry", () => {
  assert.equal(parseFast("重试").action, "task.retry");
  assert.equal(parseFast("重来").action, "task.retry");
  // 反例：拆镜这类改写意图不该被当成重试
  assert.equal(parseFast("重新拆镜"), null);
});

/* --------------------- 40 字上限 / worthLlm / 拒绝 --------------------- */

test("超过 40 字放弃 L1 快路径（留给 L2）", () => {
  const long = `${"这一句话要很长很长很长很长很长".repeat(3)}暂停`;
  assert.ok(long.length > 40);
  assert.equal(parseFast(long), null, "超长句不该在 L1 命中");
  // 但它确实需要模型：含疑问词
  assert.equal(worthLlm(`${"很长很长很长很长很长很长很长很长很长很长".repeat(2)}怎么办？`), true);
});

test("worthLlm：太短不发模型，正常疑问/短句才发", () => {
  assert.equal(worthLlm(""), false);
  assert.equal(worthLlm("嗯"), false);
  assert.equal(worthLlm("帮我把第 3 集重新弄一遍"), true);
  assert.equal(worthLlm("这镜怎么又是废片"), true);
});

test("白名单外：目录里没有的意图不得被解析出来", () => {
  // spec §5 明确不实现的意图
  assert.equal(parseFast("把这段改成旁白"), null);
  assert.equal(parseFast("换个画风"), null);
  assert.equal(parseFast("重新拆镜"), null);
  // 所有 L1 产出的 action 必须在 ACTIONS 目录内
  const ids = actionIds();
  const samples = ["全部重试", "暂停", "停止", "继续", "第 2 集", "重出这镜", "重试"];
  for (const s of samples) {
    const hit = parseFast(s);
    assert.ok(hit, `「${s}」应命中`);
    assert.ok(ids.has(hit.action), `「${s}」解析出的 ${hit.action} 不在 ACTIONS 里`);
  }
});

/* ------------------------- chips 与目录一致性 ------------------------- */

test("ACTIONS 目录共 29 个动作（28 条 spec 表 + dispatch.resume）", () => {
  // 29 而不是 28：spec §5 的 28 条之外，派单续跑需要一个目录内的 id，
  // 「确认后继续派单」由 dispatch 生成、parse 不产出它（见 actions.ts 该条注释）。
  assert.equal(actionIds().size, 29);
});

test("chips 里的 id 必须全部在 ACTIONS 内，且不含表外动作", () => {
  const ids = actionIds();
  const chips = chipIds();
  assert.ok(chips.length >= 4, "chips 不该是空的");
  for (const id of chips) {
    assert.ok(ids.has(id), `chips 里的 ${id} 不在 ACTIONS 里（点了没反应的假按钮）`);
  }
  assert.ok(!chips.includes("episode.plan"), "episode.plan 是表外动作，必须已移除");
});