/**
 * 首页输入条 · 正文输入：rows=4 起，支持拖入 TXT/MD，Ctrl/⌘+Enter 直接开机。
 */
import type { RefObject } from "react";

export function ComposerInput({
  draft,
  placeholder,
  taRef,
  onDraft,
  onDropFile,
  onSubmit,
}: {
  draft: string;
  placeholder: string;
  taRef: RefObject<HTMLTextAreaElement | null>;
  onDraft: (v: string) => void;
  onDropFile: (f: File) => void;
  onSubmit: () => void;
}) {
  return (
    <>
      {/* 正文输入：rows=4 起，输入条整体抬高，长句不用边写边滚 */}
      <textarea
        ref={taRef}
        rows={4}
        value={draft}
        onDragOver={(e) => {
          // PRD 页面 1「外部素材喂料」：拖入本地小说 TXT 直接读进输入框
          if (e.dataTransfer?.types?.includes("Files")) {
            e.preventDefault();
            e.dataTransfer.dropEffect = "copy";
          }
        }}
        onDrop={(e) => {
          const f = e.dataTransfer?.files?.[0];
          if (!f) return;
          e.preventDefault();
          onDropFile(f);
        }}
        onChange={(e) => onDraft(e.target.value)}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
            e.preventDefault();
            onSubmit();
          }
        }}
        placeholder={placeholder}
        className="block min-h-[104px] w-full resize-none border-0 bg-transparent px-1 py-1 text-title leading-[1.8] text-ink-100 outline-none placeholder:text-ink-500"
      />

      <div className="mt-1 flex items-center gap-1.5 text-note text-ink-600">
        <span>可直接把小说 TXT / MD 拖进输入框</span>
        <span className="text-ink-700">·</span>
        <span>只读前 4000 字</span>
      </div>
    </>
  );
}