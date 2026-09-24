import { useEffect, useRef, useState, type RefObject } from "react";
import type { FlagReason } from "@/db/schema";

const REASONS: { value: FlagReason; label: string }[] = [
  { value: "wrong", label: "Wrong (removes card from rotation)" },
  { value: "unclear", label: "Unclear" },
  { value: "too_easy", label: "Too easy" },
  { value: "duplicate", label: "Duplicate" },
];

const FOCUSABLE = 'button:not([disabled]), select:not([disabled]), textarea:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Modal flag form: `role="dialog"` + `aria-modal`, Tab/Shift+Tab cycle inside it, Escape closes,
 * and focus goes back to `returnFocus` (the Flag button) or to whatever was focused before.
 * Its keydown handler stops propagation so the session's global shortcuts never see these keys.
 */
export function FlagPopover({
  onSubmit,
  onClose,
  returnFocus,
  fallbackFocus,
}: {
  onSubmit: (reason: FlagReason, note: string) => void;
  onClose: () => void;
  returnFocus?: RefObject<HTMLElement | null>;
  /** Used when `returnFocus` is gone or disabled (e.g. the Flag button while the flag is saving). */
  fallbackFocus?: RefObject<HTMLElement | null>;
}) {
  const [reason, setReason] = useState<FlagReason>("unclear");
  const [note, setNote] = useState("");
  const ref = useRef<HTMLFormElement>(null);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const target = returnFocus;
    const fallback = fallbackFocus;
    return () => {
      // Runs on unmount (close or submit). A caller that moves focus afterwards (the session
      // focusing the next card) simply overrides this.
      const usable = (el: HTMLElement | null | undefined): el is HTMLElement =>
        Boolean(el && el.isConnected && !el.hasAttribute("disabled"));
      const el = [target?.current, fallback?.current, previous].find(usable);
      el?.focus({ preventScroll: true });
    };
  }, [returnFocus, fallbackFocus]);

  const trapTab = (e: React.KeyboardEvent) => {
    if (e.key !== "Tab" || !ref.current) return;
    const items = Array.from(ref.current.querySelectorAll<HTMLElement>(FOCUSABLE));
    if (items.length === 0) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  return (
    <form
      ref={ref}
      role="dialog"
      aria-modal="true"
      aria-labelledby="flag-popover-title"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(reason, note);
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") {
          e.preventDefault();
          onClose();
        } else {
          trapTab(e);
        }
      }}
      className="absolute right-0 top-full z-30 mt-2 w-72 space-y-3 rounded-md border border-zinc-700 bg-zinc-900 p-3 shadow-lg"
    >
      <h2 id="flag-popover-title" className="text-sm font-medium text-zinc-200">
        Flag this card
      </h2>
      <label className="block space-y-1">
        <span className="text-xs text-zinc-400">Reason</span>
        <select
          value={reason}
          onChange={(e) => setReason(e.target.value as FlagReason)}
          autoFocus
          className="w-full rounded-md border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-sm"
        >
          {REASONS.map((r) => (
            <option key={r.value} value={r.value}>
              {r.label}
            </option>
          ))}
        </select>
      </label>
      <label className="block space-y-1">
        <span className="text-xs text-zinc-400">Note (optional)</span>
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={2}
          className="w-full rounded-md border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-sm"
        />
      </label>
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onClose} className="rounded-md px-2 py-1 text-xs text-zinc-400 hover:text-zinc-100">
          Cancel
        </button>
        <button type="submit" className="rounded-md bg-zinc-100 px-2.5 py-1 text-xs font-medium text-zinc-900 hover:bg-white">
          Flag card
        </button>
      </div>
    </form>
  );
}
