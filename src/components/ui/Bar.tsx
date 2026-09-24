/**
 * Accessible horizontal progress bar (`role="progressbar"` with values). The one bar used by the
 * review session, dashboard, tracks and stats pages. `className` sets height/width, `fillClassName`
 * the fill colour.
 */
export function Bar({
  value,
  max,
  label,
  valueText,
  className = "h-1",
  fillClassName = "bg-emerald-500",
}: {
  value: number;
  max: number;
  label: string;
  valueText?: string;
  className?: string;
  fillClassName?: string;
}) {
  const clamped = Math.min(Math.max(value, 0), Math.max(max, 0));
  const pct = max > 0 ? Math.round((clamped / max) * 100) : 0;
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={clamped}
      aria-valuetext={valueText}
      className={`overflow-hidden rounded bg-zinc-800 ${className}`}
    >
      <div className={`h-full transition-all ${fillClassName}`} style={{ width: `${pct}%` }} />
    </div>
  );
}
