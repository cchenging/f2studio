/**
 * 角色与场景（部门制重设计 · casting workbench）
 *
 * 卡墙 + 抽屉两段式：卡墙选角色，抽屉向左加宽并左右分栏（左 56%＝完整图 + 图片生成设置 + 角色设计提示词，右 44%＝9 行角色信息 + 配音音色 + 删除角色），全部平铺无折叠。
 * 定妆口径与资产页同源：只认 adopted_path / casting_ref，ref_images 非空 ≠ 已采用参考图。
 * 本集出场 = 正文弱匹配（scriptText.includes(name)），0 命中只影响展示，绝不锁编辑；
 * 手动勾选的覆盖名单只存浏览器 localStorage（按 项目+集），可随时清除回到弱匹配。
 * 深链承接：读 sessionStorage["f2studio.assetFocus"]（分镜等他页写入的角色 id），用后清除；本页不再写该键。
 *
 * P3 拆分后本文件只剩组装壳：
 *  - 逻辑 ./casting/useCastingPage.ts
 *  - 卡墙 ./casting/sections/CastWall.tsx，抽屉 ./casting/sections/CastDrawer.tsx
 *  - 弹窗 ./casting/sections/CastModals.tsx，抽屉各卡 ./casting/sections/CastDetailCards.tsx
 */
import { useEffect, useState } from "react";
import { Button, EmptyState } from "../components/ui";
import { api } from "../lib/api";
import { cn } from "../lib/utils";
import { AssetLite } from "../components/AssetLite";
import { CastWall } from "./casting/sections/CastWall";
import { CastDrawer } from "./casting/sections/CastDrawer";
import { CastModals } from "./casting/sections/CastModals";
import { useCastingPage } from "./casting/useCastingPage";

export function CastingView() {
  const page = useCastingPage();
  const { ASSET_TABS, assetTab, project, projectId, setAssetTab } = page;

  /* 资产齐备汇总：让「有几个没出图」出现在必经路径上，而不是藏在子页工具栏里 */
  const [assetStat, setAssetStat] = useState<{ loc: [number, number]; prop: [number, number] } | null>(null);
  useEffect(() => {
    if (!projectId) {
      setAssetStat(null);
      return;
    }
    let alive = true;
    void Promise.all([
      api.assetList<{ id: string; photo_count?: number; deleted_at?: string }>("location", projectId).catch(() => []),
      api.assetList<{ id: string; photo_count?: number; deleted_at?: string }>("prop", projectId).catch(() => []),
    ]).then(([loc, prop]) => {
      if (!alive) return;
      const calc = (rows: Array<{ id: string; photo_count?: number; deleted_at?: string }>) => {
        const live = (rows ?? []).filter((r) => !String(r.deleted_at ?? "").trim());
        return [live.filter((r) => Number(r.photo_count ?? 0) > 0).length, live.length] as [number, number];
      };
      setAssetStat({ loc: calc(loc as never), prop: calc(prop as never) });
    });
    return () => {
      alive = false;
    };
  }, [projectId, assetTab]);

  const castTotal = page.rows.length;
  const castReady = page.rows.filter((r) => String((r as { adopted_path?: string }).adopted_path ?? r.casting_ref ?? "").trim()).length;

  /* ---- 整页空态：角色与场景挂在项目下面 ---- */
  if (!projectId) {
    return (
      <div className="flex h-full items-center justify-center p-6">
        <EmptyState
          title="先创建一个项目"
          desc="角色与场景挂在项目下面：先去立项，再回来锁角色。"
          action={
            <Button variant="primary" onClick={() => window.dispatchEvent(new CustomEvent("f2-goto", { detail: "projects" }))}>
              去立项
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* PRD 页面 4：角色与场景四个子页（2027-01-01 统一工具带，取消 px-6/pt-3 额外缩进） */}
      <div className="f2-band f2-band-page shrink-0 gap-1 px-3 py-2">
        {ASSET_TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => {
              setAssetTab(t.key);
              window.dispatchEvent(
                new CustomEvent("f2-focus", { detail: { kind: "子页", name: t.label } }),
              );
            }}
            className={cn(
              "f2-focus rounded-md px-2.5 py-1 text-micro transition-colors",
              assetTab === t.key ? "bg-white/10 text-ink-100" : "text-ink-500 hover:bg-white/5 hover:text-ink-200",
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* 资产齐备汇总条：缺图就直接把人送到对应子页 */}
      <div className="mt-3 flex shrink-0 flex-nowrap items-center gap-2 overflow-x-auto rounded-card bg-ink-900/60 px-3 py-2 text-micro text-ink-400 [&>*]:shrink-0">
        <span>角色 {castReady}/{castTotal} 已采用参考图</span>
        <span className="text-ink-700">|</span>
        <span className={assetStat && assetStat.loc[0] < assetStat.loc[1] ? "text-ink-200" : ""}>
          场景 {assetStat ? `${assetStat.loc[0]}/${assetStat.loc[1]}` : "—"} 有图
        </span>
        <span className="text-ink-700">|</span>
        <span className={assetStat && assetStat.prop[0] < assetStat.prop[1] ? "text-ink-200" : ""}>
          道具 {assetStat ? `${assetStat.prop[0]}/${assetStat.prop[1]}` : "—"} 有图
        </span>
        {assetStat && (assetStat.loc[0] < assetStat.loc[1] || assetStat.prop[0] < assetStat.prop[1]) ? (
          <>
            <span className="text-ink-500">缺图资产到对应子页点「出图」</span>
            <Button size="sm" variant="outline" onClick={() => setAssetTab(assetStat.loc[0] < assetStat.loc[1] ? "location" : "prop")}>
              去补图
            </Button>
          </>
        ) : null}
      </div>

      {assetTab !== "character" ? (
        <AssetLite kind={assetTab} projectId={String(project?.id ?? projectId ?? "")} />
      ) : null}

      <div className={assetTab === "character" ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
        <CastWall {...page} />
        <CastDrawer {...page} />
        <CastModals {...page} />
      </div>
    </div>
  );
}
