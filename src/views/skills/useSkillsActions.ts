/**
 * 技能包页 · 动作层：复制全文 / 复制目录 / 复制单文件路径 / 打开目录。
 */
import { api, isTauri } from "../../lib/api";
import { joinPath } from "./shared";
import type { SkillsState } from "./useSkillsState";

export function useSkillsActions(state: SkillsState) {
  const { list, active, preview, setCopied, pathCopied, setPathCopied, setErr } = state;

  async function copyText() {
    if (!preview?.text) return;
    try {
      await navigator.clipboard.writeText(preview.text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      setErr("复制失败，可手动全选文本框内容");
    }
  }

  /** 复制技能包目录（路径是次级信息，但必须能一键复制去改 md） */
  async function copyDir() {
    if (!list?.dir) return;
    try {
      await navigator.clipboard.writeText(list.dir);
      setPathCopied(true);
      setTimeout(() => setPathCopied(false), 1600);
    } catch {
      setErr("复制目录失败，可手动选中路径复制");
    }
  }

  /** 复制当前阶段 md 的完整绝对路径 */
  function copyStagePath() {
    const p = active ? joinPath(list?.dir ?? "", active.file) : "";
    if (!p) return;
    void navigator.clipboard.writeText(p).then(
      () => {
        setPathCopied(true);
        setTimeout(() => setPathCopied(false), 1600);
      },
      () => setErr("复制路径失败，可手动选中复制"),
    );
  }

  function openDir() {
    if (!list?.dir) return;
    void api.openDirectory(list.dir).catch(() => undefined);
  }

  /** 桌面版才给「打开目录」，浏览器预览下不给假按钮 */
  const canOpenDir = isTauri() && !!list?.dir;

  return { copyText, copyDir, copyStagePath, openDir, canOpenDir, pathCopied, copied: state.copied };
}