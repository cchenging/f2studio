/** 胶囊选择按钮：预设项的点选态。 */
export function Pick({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={[
        "f2-focus rounded-full px-2.5 py-1 text-micro leading-none transition-colors",
        active ? "bg-emerald-950/40 text-emerald-300" : "bg-ink-950/40 text-ink-400 hover:text-ink-200",
      ].join(" ")}
    >
      {label}
    </button>
  );
}
