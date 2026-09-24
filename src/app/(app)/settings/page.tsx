import { saveSettings } from "@/lib/actions/settings";
import { getSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";

type SearchParams = Promise<{ saved?: string; error?: string }>;

const inputClass =
  "w-full rounded-md border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100 outline-none focus:border-emerald-500";

export default async function SettingsPage({ searchParams }: { searchParams: SearchParams }) {
  const [s, params] = await Promise.all([getSettings(), searchParams]);

  return (
    <div className="max-w-md space-y-6">
      <h1 className="text-2xl font-semibold">Settings</h1>
      {params.saved ? <p className="text-sm text-emerald-400">Saved.</p> : null}
      {params.error ? <p className="text-sm text-red-400">{params.error}</p> : null}

      <form action={saveSettings} className="space-y-5 rounded-lg border border-zinc-800 bg-zinc-900 p-5">
        <label className="block space-y-1.5">
          <span className="text-sm text-zinc-300">New cards per day</span>
          <input
            type="number"
            name="newCardsPerDay"
            min={0}
            max={200}
            step={1}
            required
            defaultValue={s.newCardsPerDay}
            className={inputClass}
          />
          <span className="block text-xs text-zinc-500">0–200. Due cards are never capped.</span>
        </label>

        <label className="block space-y-1.5">
          <span className="text-sm text-zinc-300">Desired retention</span>
          <input
            type="number"
            name="desiredRetention"
            min={0.7}
            max={0.97}
            step={0.01}
            required
            defaultValue={s.desiredRetention}
            className={inputClass}
          />
          <span className="block text-xs text-zinc-500">0.70–0.97. Higher means shorter intervals and more reviews.</span>
        </label>

        <label className="block space-y-1.5">
          <span className="text-sm text-zinc-300">Maximum interval (days)</span>
          <input
            type="number"
            name="maximumIntervalDays"
            min={30}
            max={36500}
            step={1}
            required
            defaultValue={s.maximumIntervalDays}
            className={inputClass}
          />
          <span className="block text-xs text-zinc-500">30–36500. No card is scheduled further out than this.</span>
        </label>

        <label className="block space-y-1.5">
          <span className="text-sm text-zinc-300">Time zone</span>
          <input
            type="text"
            name="timezone"
            required
            defaultValue={s.timezone}
            className={inputClass}
            placeholder="Europe/Berlin"
          />
          <span className="block text-xs text-zinc-500">IANA name. Decides when &quot;today&quot; starts for streaks and the new-card cap.</span>
        </label>

        <button
          type="submit"
          className="rounded-md bg-emerald-600 px-4 py-2 font-medium text-white hover:bg-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-400"
        >
          Save
        </button>
      </form>
    </div>
  );
}
