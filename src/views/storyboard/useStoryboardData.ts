/**
 * 分镜页 · 数据层（P3 拆分：只做代码移动）
 *
 * 场景下拉、深链定位、镜头列表读取，以及草案成因 / 门禁 / 角色表三份副作用数据。
 */
import { hasOverlayOpen } from "../../lib/overlay";
import { useCallback, useEffect } from "react";
import { api, type Character, type Shot } from "../../lib/api";
import { clearShotFocus, normalizeShotFocus, pendingShotFocus, rememberShotFocus, type ShotFocus } from "../../lib/focusShot";
import { useJobRefresh } from "../../lib/useJobRefresh";
import type { StoryboardState } from "./useStoryboardState";

export function useStoryboardData(s: StoryboardState) {
  const {
    episode,
    project,
    shots,
    gateNonce,
    setShots,
    setLocations,
    setProps,
    setView,
    setSelId,
    setEditing,
    setGate,
    setChars,
    setCharWarn,
  } = s;

  // P7-6：场景下拉的选项（按项目取 location；失败就只剩「未绑定」一项，不影响编辑镜头）
  useEffect(() => {
    let alive = true;
    if (!project?.id) {
      setLocations([]);
      return;
    }
    void (async () => {
      try {
        const rows = await api.list<{ id: string; name?: string }>("location", "project_id", project.id);
        if (!alive) return;
        setLocations(
          rows
            .map((r) => ({ id: String(r.id ?? ""), name: String(r.name ?? "").trim() }))
            .filter((r) => !!r.id),
        );
      } catch {
        if (alive) setLocations([]);
      }
    })();
    return () => {
      alive = false;
    };
  }, [project?.id]);

  // 道具下拉选项：与场景同一套加载方式，失败就只剩「未绑定」
  useEffect(() => {
    let alive = true;
    if (!project?.id) {
      setProps([]);
      return;
    }
    void (async () => {
      try {
        const rows = await api.list<{ id: string; name?: string }>("prop", "project_id", project.id);
        if (!alive) return;
        setProps(
          rows
            .map((r) => ({ id: String(r.id ?? ""), name: String(r.name ?? "").trim() }))
            .filter((r) => !!r.id),
        );
      } catch {
        if (alive) setProps([]);
      }
    })();
    return () => {
      alive = false;
    };
  }, [project?.id]);

  // 深链定位（FR-6.18 / G-12）：从资产页或命令面板内容检索跳过来时，切到表格视图并高亮/滚动到目标镜。
  // 目标镜可能随切集异步加载（事件先到、镜头后到）：事件先挂起，镜头列表到位后再落位。
  const applyShotFocus = useCallback(
    (d: ShotFocus): boolean => {
      const idx = Number(d?.indexNo ?? 0);
      const sid = String(d?.shotId ?? "");
      if (!sid && !(idx > 0)) return false;
      const epId = String(episode?.id ?? "");
      const hit = shots.find((s) => {
        // 只认当前集的镜头：切集瞬间 shots 里还可能是上一集的行，按同镜号误配会跳错镜
        if (epId && String(s.episode_id ?? "") && String(s.episode_id) !== epId) return false;
        return sid ? String(s.id) === sid : Number(s.index_no) === idx;
      });
      if (!hit) return false;
      clearShotFocus();
      setView("table");
      setSelId(String(hit.id));
      window.setTimeout(() => {
        const el = document.getElementById(`shot-${hit.id}`);
        el?.scrollIntoView({ block: "center", behavior: "smooth" });
      }, 60);
      return true;
    },
    [shots, episode?.id, setView, setSelId],
  );

  useEffect(() => {
    function onFocus(e: Event) {
      const d = normalizeShotFocus((e as CustomEvent).detail);
      if (!d) return;
      rememberShotFocus(d);
      applyShotFocus(d);
    }
    window.addEventListener("f2-focus-shot", onFocus as EventListener);
    return () => window.removeEventListener("f2-focus-shot", onFocus as EventListener);
  }, [applyShotFocus]);

  // 挂起的定位目标（切集加载中 / 分镜页刚挂载）：镜头列表每次更新都尝试落位一次
  useEffect(() => {
    const d = pendingShotFocus(String(episode?.id ?? ""));
    if (d) applyShotFocus(d);
  }, [shots, episode?.id, applyShotFocus]);

  const load = useCallback(async () => {
    if (!episode) {
      setShots([]);
      return;
    }
    const rows = await api.list<Shot>("shot", "episode_id", episode.id);
    // 软删的旧镜头不参与展示（重建时保留在库里，避免磁盘产物变孤儿）
    const alive = rows.filter((r) => !String(r.deleted_at ?? "").trim());
    alive.sort((a, b) => Number(a.index_no) - Number(b.index_no));
    setShots(alive);
  }, [episode?.id]);
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape" && !hasOverlayOpen()) setEditing(null);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // 任务一落库就重取镜头列表：出图 / 生视频 / 配音完成后卡片立刻可见
  useJobRefresh(load);
  // P6-1 门禁数据：镜头数变化（拆镜/删镜）后角色关联会变，必须重新统计。
  useEffect(() => {
    if (!episode?.id) {
      setGate(null);
      return;
    }
    let alive = true;
    api
      .episodeAssetReadiness(String(episode.id))
      .then((r) => {
        if (alive) setGate(r);
      })
      .catch(() => {
        if (alive) setGate(null);
      });
    return () => {
      alive = false;
    };
  }, [episode?.id, shots.length, gateNonce]);

  // 锁脸要核对的是「这一镜出场角色的提示词原句」，所以角色表必须先读进来。
  useEffect(() => {
    if (!project?.id) {
      setChars([]);
      return;
    }
    api
      .list<Character>("character", "project_id", project.id)
      .then((rows) => {
        setChars(rows);
        const withAnchor = rows.filter((c) => String(c.sheet_prompt ?? "").trim().length > 0).length;
        setCharWarn(
          rows.length === 0
            ? "本项目还没有角色，提示词检查无从核对（先去角色页生成设定板）"
            : withAnchor === 0
              ? "本项目角色都还没有提示词，锁脸这项现在核不了（先去角色页生成提示词）"
              : "",
        );
      })
      .catch((e) => {
        setChars([]);
        setCharWarn(`角色表读取失败，提示词检查已跳过：${e instanceof Error ? e.message : String(e)}`);
      });
  }, [project?.id]);

  return { load };
}

export type StoryboardData = ReturnType<typeof useStoryboardData>;
