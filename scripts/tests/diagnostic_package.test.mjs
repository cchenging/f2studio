// G-16 诊断包契约单测：后端一键导出、脱敏规则、前端入口与自动复制路径
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");

test("后端注册诊断包命令并自带最小 ZIP 封装（不新增依赖）", () => {
  const main = read("src-tauri/src/main.rs");
  assert.ok(main.includes("mod diag;"));
  assert.ok(main.includes("mod zipstore;"));
  assert.ok(main.includes("diag::diagnostic_export"));
  const cargo = read("src-tauri/Cargo.toml");
  assert.ok(!/^zip\s*=/m.test(cargo), "不引入 zip 依赖，用模块内 STORE 封装");
  const zip = read("src-tauri/src/zipstore.rs");
  assert.ok(zip.includes("0x0403_4b50") && zip.includes("0x0605_4b50"), "标准 ZIP 本地头与 EOCD");
  assert.ok(zip.includes("0x0800"), "文件名带 UTF-8 标志位，中文名可读");
});

test("诊断包内容口径：日志尾部 2000 行 + 版本信息 + 脱敏通道 + 最近 20 条失败任务", () => {
  const src = read("src-tauri/src/diag.rs");
  assert.ok(src.includes("LOG_TAIL_LINES: usize = 2000"));
  assert.ok(src.includes("FAILED_JOB_LIMIT: usize = 20"));
  for (const name of ["README.txt", "info.json", "providers.json", "failed_jobs.json", "log_tail.txt"]) {
    assert.ok(src.includes(`"${name}"`), `缺少条目 ${name}`);
  }
  assert.ok(src.includes("diagnostics"), "产出在数据目录 diagnostics 下");
  assert.ok(src.includes("f2studio-diag-"), "文件名带时间戳");
  assert.ok(src.includes("while out_path.exists()"), "同秒重名不覆盖旧包");
});

test("脱敏规则：通道去 Key、URL 去路径 query、日志抹凭据", () => {
  const src = read("src-tauri/src/diag.rs");
  assert.ok(src.includes("api_key_enc") && src.includes("has_key"), "只暴露是否配置 Key，不回传密文");
  assert.ok(src.includes("sanitize_provider"), "通道走白名单映射");
  assert.ok(src.includes("scrub_secret_line"), "日志逐行清洗");
  assert.ok(src.includes("Bearer"), "Bearer token 需抹除");
  assert.ok(src.includes("sk-"), "sk- 前缀凭据需抹除");
  assert.ok(src.includes("redact::redact"), "复用既有脱敏模块");
  assert.ok(!src.includes("api_key_enc\".into()"), "不得把密文写进包");
  const rb = read("src-tauri/src/diag.rs");
  const prod = rb.split("#[cfg(test)]")[0];
  assert.ok(!prod.includes("request_json"), "失败任务不透传原始请求快照");
  assert.ok(!prod.includes("api_key_enc\": s("), "不得把密文写进包");
});

test("前端 API 客户端与 mock 已接线", () => {
  const base = read("src/lib/api/clients/base.ts");
  assert.ok(base.includes("diagnostic_export"));
  assert.ok(base.includes("DiagExportResult"));
  assert.ok(base.includes("path: string") && base.includes("entries"));
  const mock = read("src/lib/mock/invokeHandlers/diag.ts");
  assert.ok(mock.includes("diagnostic_export"));
  assert.ok(mock.includes("action_required"));
  const inv = read("src/lib/mock/invoke.ts");
  assert.ok(inv.includes("hitDiag"));
});

test("设置页「关于」提供生成诊断包按钮，生成后自动复制路径", () => {
  const panel = read("src/views/settings/panels/AboutPanel.tsx");
  assert.ok(panel.includes("生成诊断包"));
  assert.ok(panel.includes("api.diagnosticExport()"));
  assert.ok(panel.includes("navigator.clipboard.writeText(r.path)"), "生成后自动复制路径到剪贴板");
  assert.ok(panel.includes("复制路径"), "剪贴板被拒时仍可手动复制");
  assert.ok(panel.includes("diag.entries"), "展示包内条目");
  assert.ok(panel.includes("diag.failed_jobs") && panel.includes("diag.log_lines"));
  assert.ok(panel.includes("打开目录"));
  assert.ok(panel.includes("生成失败"));
});
