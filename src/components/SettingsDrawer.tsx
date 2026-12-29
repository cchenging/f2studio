/**
 * 2026-12-29 导航重构：项目工作区右上角「⚙ 设置」右侧抽屉（约 420px）。
 *
 * 只放两件：
 *   1. 模型通道选择（图 / 视频 / 配音 / 合成，即 KINDS 四类）——复用 `SettingsShell` 同一份数据源
 *      （`useSettings()`，与 PG-10 完整设置页是同一组后端命令 / 同一份本地存储；本组件不另存偏好，
 *      不新增后端命令，禁止双份状态）；
 *   2. 项目参数：风格（project.config_json.style_key + style_prompt）、视频比例（project.config_json.aspect_ratio）
 *      ——直接读写项目行（与「项目设定」页同一份 ProjectConfig），改完同步刷新项目列表。
 *
 * 底部「打开完整设置 →」跳到 PG-10（ws = settings）；Esc / 点遮罩关闭，不丢工作区状态。
 */
import { useEffect, useState } from "react";
import { Settings2, SlidersHorizontal, X } from "lucide-react";
import { api, type Project } from "../lib/api";
import { cn } from "../lib/utils";
import { toast } from "./ui";
import { useApp } from "../store";
import { useSettings } from "../views/settings/useSettings";
import { KINDS, healthOf } from "../views/settings/shared";
import { ASPECT_RATIOS, STYLE_LIBRARY, type ProjectConfig } from "../lib/writing/shared";
import { ratioBox } from "../lib/writing/shared";

export function SettingsDrawer({
  open,
  onClose,
  onOpenFull,
}: {
  open: boolean;
  onClose: () => void;
  /** 底部「打开完整设置 →」：跳 PG-10（ws = settings） */
  onOpenFull: () => void;
}) {
  const { project, projectId, reloadProjects } = useApp();
  // 与 PG-10 完整设置页同一份数据源（同一后端命令 / 同一本地文件），不另建状态
  const s = useSettings();

  // ── 项目参数（读写 project 行，与「项目设定」页同一份 ProjectConfig）──
  const cfg: ProjectConfig = (() => {
    try {
      return JSON.parse(String(project?.config_json ?? "{}") || "{}") as ProjectConfig;
    } catch {
      return {};
    }
  })();
  const [aspect, setAspect] = useState(cfg.aspect_ratio ?? "9:16");
  const [styleKey, setStyleKey] = useState(cfg.style_key ?? "");
  useEffect(() => {
    try {
      const c = JSON.parse(String(project?.config_json ?? "{}") || "{}") as ProjectConfig;
      setAspect(c.aspect_ratio ?? "9:16");
      setStyleKey(c.style_key ?? "");
    } catch {
      setAspect("9:16");
      setStyleKey("");
    }
  }, [project?.id, project?.config_json]);

  // Esc 关闭（与 PG-10 的 Esc 语义一致）
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  /** 写回项目参数：先本地 state 再整包写回 config_json（后端按列白名单部分更新） */
  const saveCfg = async (patch: Partial<ProjectConfig>) => {
    if (!project) return;
    const next: ProjectConfig = { ...cfg, ...patch };
    try {
      await api.upsert<Project>("project", { id: project.id, config_json: JSON.stringify(next) } as Partial<Project>);
      await reloadProjects();
    } catch (e) {
      toast({ text: `保存项目参数失败：${String(e)}`, tone: "err" });
    }
  };

  const pickAspect = (v: string) => {
    setAspect(v);
    void saveCfg({ aspect_ratio: v });
  };
  const pickStyle = (key: string) => {
    const st = STYLE_LIBRARY.find((x) => x.key === key);
    if (!st) return;
    setStyleKey(key);
    void (async () => {
      try {
        await api.upsert<Project>("project", {
          id: projectId,
          config_json: JSON.stringify({ ...cfg, style_key: st.key }),
          style_prompt: st.prompt,
        } as Partial<Project>);
        await reloadProjects();
      } catch (e) {
        toast({ text: `保存风格失败：${String(e)}`, tone: "err" });
      }
    })();
  };

  const kindRows = (k: string) => s.rows.filter((r) => String(r.kind) === k);
  const kindMode = (k: string) => {
    const mine = kindRows(k);
    const on = mine.filter((r) => Number(r.enabled)).length;
    const bad = mine.filter((p) => {
      const st = healthOf(p, s.results[p.id]).state;
      return st === "nokey" || st === "fail";
    }).length;
    return { count: mine.length, on, bad };
  };

  return (
    <>
      {/* 遮罩：点遮罩关闭（不丢工作区状态） */}
      {open ? (
        <div
          className="fixed inset-0 z-[75] bg-black/40"
          onClick={onClose}
          aria-hidden="true"
          data-f2-settings-mask="1"
        />
      ) : null}
      {/* 右侧抽屉：约 420px 宽，常驻挂载只切可见性（避免每次开关重挂状态） */}
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="设置"
        aria-hidden={!open}
        data-f2-settings-drawer="1"
        className={cn(
          "fixed right-0 top-0 z-[76] flex h-full w-[420px] max-w-[92vw] flex-col border-l border-ink-800 bg-ink-950 shadow-2xl transition-transform duration-200",
          open ? "translate-x-0" : "pointer-events-none translate-x-full",
        )}
      >
        {/* 抽屉头 */}
        <div className="flex h-12 shrink-0 items-center gap-2 border-b border-ink-800 px-4">
          <Settings2 size={16} strokeWidth={1.5} className="text-ink-400" />
          <h2 className="text-title font-semibold tracking-tight text-ink-100">设置</h2>
          <span className="text-micro text-ink-500">Esc 关闭，回到当前工作区</span>
          <button
            type="button"
            onClick={onClose}
            title="关闭设置（Esc）"
            aria-label="关闭设置"
            className="f2-focus ml-auto grid h-6 w-6 place-items-center rounded-tag text-ink-400 transition-colors hover:bg-ink-800 hover:text-ink-100"
          >
            <X size={18} strokeWidth={1.5} />
          </button>
        </div>

        {/* 抽屉体 */}
        <div className="f2-thin-scroll min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-3">
          {/* 1. 模型通道选择（图 / 视频 / 配音 / 合成）——数据与 PG-10 同一份 */}
          <section>
            <div className="mb-2 flex items-center gap-1.5">
              <SlidersHorizontal size={14} strokeWidth={1.5} className="text-ink-400" />
              <span className="text-body font-medium text-ink-200">模型通道选择</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {KINDS.map((k) => {
                const m = kindMode(k.key);
                return (
                  <button
                    key={k.key}
                    type="button"
                    onClick={() => {
                      try {
                        localStorage.setItem("f2studio.settings.tab", "model");
                      } catch {
                        /* 存不住只影响完整设置落在哪个分组 */
                      }
                      onOpenFull();
                    }}
                    title={`${k.label}通道：${m.on}/${m.count} 启用${m.bad > 0 ? `，${m.bad} 条有问题` : ""}（点击打开完整设置管理）`}
                    className="f2-focus flex flex-col items-start gap-1 rounded-ctl bg-ink-900 px-2.5 py-2 text-left transition-colors hover:bg-ink-850"
                  >
                    <span className="flex w-full items-center gap-1.5">
                      <span className="text-note text-ink-200">{k.label}</span>
                      <span
                        className={cn(
                          "ml-auto text-micro",
                          m.count === 0 ? "text-amber-400" : m.bad > 0 ? "text-red-400" : "text-ink-400",
                        )}
                      >
                        {m.count === 0 ? "缺" : `${m.on}/${m.count}`}
                      </span>
                    </span>
                    <span className="truncate text-micro text-ink-600">
                      {kindRows(k.key)
                        .map((r) => String(r.model || r.name || ""))
                        .join(" · ")
                        .slice(0, 40) || "还没配置"}
                    </span>
                  </button>
                );
              })}
            </div>
            <p className="mt-2 text-micro text-ink-600">
              与「设置 → 模型通道」同一份数据；新增 / 改密钥 / 测连接请在完整设置里操作。
            </p>
          </section>

          {/* 2. 项目参数：风格 / 视频比例 */}
          <section>
            <div className="mb-2 flex items-center gap-1.5">
              <span className="text-body font-medium text-ink-200">项目参数</span>
            </div>

            <div className="space-y-2">
              <div className="text-micro text-ink-500">风格（{STYLE_LIBRARY.find((x) => x.key === styleKey)?.name ?? "未选择"}）</div>
              <div className="flex flex-wrap gap-1.5">
                {STYLE_LIBRARY.map((st) => {
                  const on = styleKey === st.key;
                  return (
                    <button
                      key={st.key}
                      type="button"
                      onClick={() => pickStyle(st.key)}
                      title={`使用风格：${st.name}（${st.category}）`}
                      className={cn(
                        "f2-focus inline-flex h-7 items-center rounded-tag px-2 text-micro transition-colors",
                        on ? "bg-ember-500/15 text-ember-300" : "bg-ink-900 text-ink-400 hover:bg-ink-850 hover:text-ink-200",
                      )}
                    >
                      {st.name}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="mt-4 space-y-2">
              <div className="text-micro text-ink-500">视频比例</div>
              <div className="grid grid-cols-3 gap-2">
                {ASPECT_RATIOS.map((r) => {
                  const on = aspect === r.value;
                  const box = ratioBox(r.value);
                  return (
                    <button
                      key={r.value}
                      type="button"
                      onClick={() => pickAspect(r.value)}
                      title={`视频比例：${r.label}`}
                      className={cn(
                        "f2-focus flex items-center gap-2 rounded-ctl px-2 py-1.5 text-note transition-colors",
                        on ? "bg-ember-500/10 text-ember-200" : "bg-ink-900 text-ink-400 hover:bg-ink-850 hover:text-ink-200",
                      )}
                    >
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center">
                        <span
                          className={cn("block rounded-tag", on ? "bg-ember-400" : "bg-ink-600")}
                          style={{ width: box.width, height: box.height }}
                        />
                      </span>
                      <span className="truncate">{r.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </section>
        </div>

        {/* 底部：打开完整设置 → PG-10 */}
        <div className="flex shrink-0 items-center justify-between border-t border-ink-800 px-4 py-2.5">
          <span className="text-micro text-ink-600">与设置页同一份存储，改完两边一致</span>
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenFull();
            }}
            className="f2-focus inline-flex h-7 items-center rounded-ctl px-2.5 text-note text-ember-300 transition-colors hover:bg-ember-500/10"
          >
            打开完整设置 →
          </button>
        </div>
      </aside>
    </>
  );
}
