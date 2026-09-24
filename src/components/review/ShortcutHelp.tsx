const SHORTCUTS: { keys: string[]; action: string }[] = [
  { keys: ["Space", "Enter"], action: "Reveal the answer" },
  { keys: ["A–D"], action: "Pick a multiple-choice option (before reveal)" },
  { keys: ["1"], action: "Grade Again (after reveal)" },
  { keys: ["2"], action: "Grade Hard (after reveal)" },
  { keys: ["3"], action: "Grade Good (after reveal)" },
  { keys: ["4"], action: "Grade Easy (after reveal)" },
  { keys: ["Z"], action: "Undo the last grade" },
  { keys: ["F"], action: "Flag the current card" },
  { keys: ["?"], action: "Show or hide this help" },
  { keys: ["Esc"], action: "Close this help or the flag form" },
];

/** Escape is handled by the session's keyboard handler, which owns all global keys. */
export function ShortcutHelp({ onClose }: { onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="shortcut-help-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm rounded-lg border border-zinc-700 bg-zinc-900 p-5 shadow-xl"
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 id="shortcut-help-title" className="text-base font-semibold">
            Keyboard shortcuts
          </h2>
          <button
            type="button"
            onClick={onClose}
            autoFocus
            className="rounded-md px-2 py-1 text-xs text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
          >
            Close (Esc)
          </button>
        </div>
        <ul className="space-y-1.5 text-sm">
          {SHORTCUTS.map((s) => (
            <li key={s.action} className="flex items-center justify-between gap-3">
              <span className="text-zinc-300">{s.action}</span>
              <span className="flex shrink-0 gap-1">
                {s.keys.map((k) => (
                  <kbd key={k} className="rounded bg-zinc-800 px-1.5 py-0.5 text-xs text-zinc-400">
                    {k}
                  </kbd>
                ))}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
