import type { Rating } from "@/lib/xp";

const GRADES: { rating: Rating; label: string; className: string }[] = [
  { rating: 1, label: "Again", className: "border-red-500/60 hover:bg-red-500/10" },
  { rating: 2, label: "Hard", className: "border-amber-500/60 hover:bg-amber-500/10" },
  { rating: 3, label: "Good", className: "border-emerald-500/60 hover:bg-emerald-500/10" },
  { rating: 4, label: "Easy", className: "border-sky-500/60 hover:bg-sky-500/10" },
];

export function GradeBar({
  labels,
  disabled,
  onGrade,
}: {
  labels: Record<Rating, string>;
  disabled: boolean;
  onGrade: (rating: Rating) => void;
}) {
  return (
    <div role="group" aria-label="Grade" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {GRADES.map((g) => (
        <button
          key={g.rating}
          type="button"
          disabled={disabled}
          onClick={() => onGrade(g.rating)}
          aria-label={`${g.label}, next review in ${labels[g.rating]} (key ${g.rating})`}
          className={`min-h-12 w-full rounded-md border bg-zinc-900 px-2 py-2.5 text-sm transition focus:outline-none focus:ring-2 focus:ring-emerald-500 disabled:opacity-50 ${g.className}`}
        >
          <span className="block font-medium">
            <kbd className="mr-1.5 rounded bg-zinc-800 px-1 text-xs text-zinc-400">{g.rating}</kbd>
            {g.label}
          </span>
          <span className="block text-xs text-zinc-500">{labels[g.rating]}</span>
        </button>
      ))}
    </div>
  );
}
