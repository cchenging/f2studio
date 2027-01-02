/**
 * 角色与场景卡墙 + 工具条 + 设定弹窗入口（P3 拆分自 views/CastingView.tsx）
 *
 * 纯展示：props 由 views/CastingView.tsx 从 useCastingPage 取出下发，组件内不调 api.*。
 */
import { ACTIONS } from "../../../lib/actions";
import { AssetToolbar } from "../../../components/AssetToolbar";
import { BlockedHint } from "../../../components/BlockedHint";
import { Button, EmptyState, Modal } from "../../../components/ui";
import { CastCard, CastListRow } from "./CastCard";
import type { ChipKey } from "../shared";
import { Dot } from "../../../components/casting/parts";
import { LayoutGrid, List, Plus } from "lucide-react";
import { SettingPanel } from "../../../components/SettingPanel";
import { cn } from "../../../lib/utils";
import { needsAnchor } from "../../../lib/assetState";
import type { CastingPage } from "../useCastingPage";

type CastWallProps = Pick<CastingPage, 
  | "anchorBusy"
  | "anchorProg"
  | "castingBusy"
  | "castingProg"
  | "chip"
  | "createChar"
  | "syncFromScript"
  | "episode"
  | "fillAnchors"
  | "filtered"
  | "gate"
  | "genAllCasting"
  | "gotoStoryboard"
  | "hasScript"
  | "keyword"
  | "mode"
  | "nocastN"
  | "onstageIds"
  | "openDrawer"
  | "openPick"
  | "openId"
  | "project"
  | "rows"
  | "setChip"
  | "setKeyword"
  | "setMode"
  | "setSettingOpen"
  | "settingOpen">;

export function CastWall(p: CastWallProps) {
  const { anchorBusy, anchorProg, castingBusy, castingProg, chip, createChar, episode, fillAnchors, syncFromScript,
    filtered, gate, genAllCasting, gotoStoryboard, hasScript, keyword, mode, nocastN, onstageIds,
    openDrawer, openId, openPick, project, rows, setChip, setKeyword, setMode, setSettingOpen, settingOpen,
  } = p;
  return (
    <>
      {/* 工具条：与场景/道具/视频三子页同一组件 AssetToolbar（搜索 → 筛选 → 自动分析 → 出图 N → 新建 → 下一步） */}
      <AssetToolbar
        keyword={keyword}
        onKeyword={setKeyword}
        keywordPlaceholder="搜名称 / 定位 / 提示词文本"
        filters={[
          { key: "all", label: "全部角色" },
          { key: "ready", label: "已就绪" },
          { key: "unready", label: "未就绪" },
          { key: "nocast", label: "未采用参考图" },
          { key: "onstage", label: "本集出场" },
        ]}
        filter={chip}
        onFilter={(k) => setChip(k as ChipKey)}
        filterTitle="仅看缺项"
        styleNote={
          project?.style_prompt
            ? {
                text: String(project.style_prompt).slice(0, 12),
                onClick: () => window.dispatchEvent(new CustomEvent("f2-goto", { detail: "settings" })),
              }
            : null
        }
        analyze={{
          label: ACTIONS.fillPrompt.label,
          busyLabel: `补提示词 ${anchorProg}`,
          busy: anchorBusy,
          disabled: anchorBusy || !needsAnchor(rows.map((r) => ({ sheet_prompt: String(r.sheet_prompt ?? ""), appearance: String(r.appearance ?? "") }))),
          title: "给还没有提示词的条目补上提示词",
          onClick: () => void fillAnchors(),
        }}
        gen={{
          label: "出图",
          count: nocastN,
          tone: "outline",
          busy: castingBusy,
          busyLabel: `出参考图中 ${castingProg}`,
          disabled: castingBusy || nocastN === 0,
          title: nocastN === 0 ? "所有角色都已采用参考图" : `给 ${nocastN} 个未采用参考图角色逐个出三视图（每人 3 张）`,
          onClick: () => void genAllCasting(),
        }}
        primary={{ label: "新建角色", onClick: () => void createChar() }}
        next={{
          label: "下一步：分镜制作",
          title: "角色参考图齐了就去排镜头",
          onClick: gotoStoryboard,
        }}
        extra={
          <>
            <Button size="sm" variant="outline" onClick={() => void syncFromScript()} title="按已定稿剧本重建角色表：新增、更新、归档多余角色，重复主角降级">
              按剧本更新角色
            </Button>
            <div className="flex overflow-hidden rounded bg-ink-850">
              <button
                type="button"
                className={cn("flex items-center gap-1 px-2 py-1 text-micro", mode === "wall" ? "bg-ink-800 text-ink-100" : "text-ink-400 hover:text-ink-200")}
                onClick={() => setMode("wall")}
              >
                <LayoutGrid size={12} /> 卡墙
              </button>
              <button
                type="button"
                className={cn("flex items-center gap-1 px-2 py-1 text-micro", mode === "list" ? "bg-ink-800 text-ink-100" : "text-ink-400 hover:text-ink-200")}
                onClick={() => setMode("list")}
              >
                <List size={12} /> 列表
              </button>
            </div>
            <Button
              variant="ghost"
              size="sm"
              className="h-8 shrink-0 px-2 text-micro"
              title="生成世界观 / 人物 / 道具 / 场景并入库"
              onClick={() => setSettingOpen(true)}
            >
              世界观设定
            </Button>
          </>
        }
      />

      <Modal open={settingOpen} onClose={() => setSettingOpen(false)} title="世界观 / 人物 / 道具 / 场景" size="xl">
        <SettingPanel />
      </Modal>

      {/* 弱匹配 0 命中兜底横幅：主体仍是全项目卡墙，绝不空白 */}
      {episode && rows.length > 0 && onstageIds.size === 0 ? (
        <div className="mx-4 mt-2 flex flex-wrap items-center gap-2 rounded-md bg-ink-850/60 px-3 py-2">
          <Dot tone="miss" />
          <span className="text-body font-semibold text-ink-100">本集出场名单待确认</span>
          <span className="text-micro text-ink-500">
            {hasScript ? "还没识别出本集出场角色，确认后卡片上的已采用参考图标记更准（不影响编辑）" : "本集还没有剧本：可手动勾选出场角色"}
          </span>
          <span className="min-w-4 flex-1" />
          <Button size="sm" variant="ghost" onClick={openPick}>
            手动勾选出场角色
          </Button>
        </div>
      ) : null}
      <BlockedHint
        className="mx-4 mt-2"
        reason={gate && gate.not_ready.length > 0 ? `还差参考图：${gate.not_ready.join("、")}（没有参考图的角色无法保证跨镜一致）` : null}
      />

      {/* 主体：卡墙 / 列表 */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6 pt-2">
        {rows.length === 0 ? (
          <div className="flex h-full items-center justify-center">
            <EmptyState
              title="这个项目还没有角色"
              desc="先建第一个角色：锁提示词、出三视图，再进分镜。"
              action={
                <Button variant="primary" onClick={() => void createChar()}>
                  新建角色
                </Button>
              }
            />
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex h-full items-center justify-center">
            <EmptyState
              title="没有符合筛选的角色"
              desc="换个关键词，或切回「全部」看看。"
              action={
                <Button
                  variant="outline"
                  onClick={() => {
                    setKeyword("");
                    setChip("all");
                  }}
                >
                  清除筛选
                </Button>
              }
            />
          </div>
        ) : mode === "wall" ? (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,196px),1fr))] gap-3">
            {filtered.map((r) => (
              <CastCard key={String(r.id)} r={r} onstage={onstageIds.has(String(r.id))} selected={String(r.id) === openId} onOpen={openDrawer} />
            ))}
            <button
              type="button"
              className="flex min-h-[180px] w-full flex-col items-center justify-center gap-1 rounded-card text-ink-500 transition hover:text-ink-300 bg-ink-850"
              onClick={() => void createChar()}
            >
              <Plus size={16} />
              <span className="text-body">新建角色</span>
            </button>
          </div>
        ) : (
          <div className="space-y-0.5">
            {filtered.map((r) => (
              <CastListRow key={String(r.id)} r={r} onstage={onstageIds.has(String(r.id))} selected={String(r.id) === openId} onOpen={openDrawer} />
            ))}
          </div>
        )}
      </div>

    </>
  );
}
