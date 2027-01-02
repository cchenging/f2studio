/**
 * 技能中心 · 动作层：启禁 / 编辑元数据 / 安装卸载。
 * 内置启禁走 skillPrefs 同一口径（真实影响 skill_off）；用户技能走后端用户数据目录命令。
 * 按「不展示技能实际内容」口径，不提供全文读取/复制全文/复制路径/打开目录。
 */
import { api } from "../../lib/api";
import {
  toggleSkill,
  updateSkillMeta,
  type InstallInput,
  type SkillMeta,
} from "../../lib/skills/skillCenter";
import type { SkillFilters, SkillsState } from "./useSkillsState";

export function useSkillsActions(state: SkillsState) {
  const { setErr, bumpMeta, setUserSkills, setModal, setActiveId, setFilters } = state;

  function openDetail(id: string) {
    setActiveId(id);
    setModal("detail");
  }

  function openEdit(id: string) {
    setActiveId(id);
    setModal("edit");
  }

  function openInstall() {
    setModal("install");
  }

  function closeModal() {
    setModal(null);
  }

  async function toggle(id: string, enabled: boolean) {
    if (id.startsWith("builtin:")) {
      if (!toggleSkill(id, enabled)) setErr("无法切换该技能状态（系统阶段不可禁用或本地存储不可用）");
      else bumpMeta();
      return;
    }
    try {
      const r = await api.skillUserUpdate({ id, enabled });
      if (!r.ok) setErr(r.error ?? "启用状态保存失败");
      else if (r.items) setUserSkills(r.items);
    } catch (e) {
      setErr(String((e as Error)?.message ?? e));
    }
  }

  async function saveMeta(
    id: string,
    patch: Partial<Pick<SkillMeta, "name" | "intro" | "roles" | "promptCategory" | "author" | "origin" | "icon" | "enabled">>,
  ) {
    if (id.startsWith("builtin:")) {
      const r = updateSkillMeta(id, patch);
      if (!r) setErr("本地存储不可用，技能信息未保存");
      else {
        bumpMeta();
        setModal(null);
      }
      return !!r;
    }
    try {
      const r = await api.skillUserUpdate({
        id,
        name: patch.name,
        intro: patch.intro,
        roles: patch.roles,
        prompt_category: patch.promptCategory,
        author: patch.author,
        origin: patch.origin,
        icon: patch.icon,
        enabled: patch.enabled,
      });
      if (!r.ok) {
        setErr(r.error ?? "技能信息保存失败");
        return false;
      }
      if (r.items) setUserSkills(r.items);
      setModal(null);
      return true;
    } catch (e) {
      setErr(String((e as Error)?.message ?? e));
      return false;
    }
  }

  async function install(input: InstallInput) {
    try {
      const r = await api.skillUserInstall({
        name: input.name,
        intro: input.intro,
        roles: input.roles,
        prompt_category: input.promptCategory,
        author: input.author,
        origin: input.origin,
        icon: input.icon,
        content: input.content,
        file: input.file,
      });
      if (!r.ok) return { ok: false, warn: r.error ?? "安装失败" };
      if (r.items) setUserSkills(r.items);
      else bumpMeta();
      return { ok: true, updated: r.updated };
    } catch (e) {
      return { ok: false, warn: String((e as Error)?.message ?? e) };
    }
  }

  async function uninstall(id: string) {
    try {
      const r = await api.skillUserUninstall(id);
      if (!r.ok) setErr(r.error ?? "卸载失败（内置技能不能卸载）");
      else {
        if (r.items) setUserSkills(r.items);
        else bumpMeta();
        setModal(null);
      }
    } catch (e) {
      setErr(String((e as Error)?.message ?? e));
    }
  }

  function patchFilters(patch: Partial<SkillFilters>) {
    setFilters((cur) => ({ ...cur, ...patch }));
  }

  return {
    openDetail, openEdit, openInstall, closeModal,
    toggle, saveMeta, install, uninstall, patchFilters,
  };
}
