import { login } from "@/lib/actions/auth";
import { safeNextPath } from "@/lib/auth";

type SearchParams = Promise<{ next?: string; error?: string }>;

export default async function LoginPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const next = safeNextPath(params.next);
  const failed = params.error === "1";

  return (
    <main className="flex min-h-screen items-center justify-center px-4">
      <form action={login} className="w-full max-w-sm space-y-5 rounded-xl border border-zinc-800 bg-zinc-900 p-6">
        <div>
          <h1 className="text-xl font-semibold">Recall</h1>
          <p className="mt-1 text-sm text-zinc-400">Enter the access secret to continue.</p>
        </div>
        <input type="hidden" name="next" value={next} />
        <label className="block space-y-1.5">
          <span className="text-sm text-zinc-300">Secret</span>
          <input
            type="password"
            name="secret"
            autoFocus
            autoComplete="current-password"
            required
            className="w-full rounded-md border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100 outline-none focus:border-emerald-500"
          />
        </label>
        {failed ? <p className="text-sm text-red-400">That secret is not correct.</p> : null}
        <button
          type="submit"
          className="w-full rounded-md bg-emerald-600 px-3 py-2 font-medium text-white hover:bg-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-400"
        >
          Sign in
        </button>
      </form>
    </main>
  );
}
