import { useState } from "react";
import type { FlagReason } from "@/db/schema";

const REASONS: { value: FlagReason; label: string }[] = [
  { value: "wrong", label: "Wrong (removes card from rotation)" },
  { value: "unclear", label: "Unclear" },
  { value: "too_easy", label: "Too easy" },
  { value: "duplicate", label: "Duplicate" },
];

export function FlagPopover({
  onSubmit,
  onClose,
}: {
  onSubmit: (reason: FlagReason, note: string) => void;
  onClose: () => void;
}) {
  const [reason, setReason] = useState<FlagReason>("unclear");
  const [note, setNote] = useState("");

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(reason, note);
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
        e.stopPropagation();
      }}
      className="absolute right-0 top-full z-10 mt-2 w-72 space-y-3 rounded-md border border-zinc-700 bg-zinc-900 p-3 shadow-lg"
    >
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
