import Link from "next/link";
import { logout } from "@/lib/actions/auth";
import { requireSession } from "@/lib/auth";

const NAV = [
  { href: "/", label: "Dashboard" },
  { href: "/review", label: "Review" },
  { href: "/tracks", label: "Tracks" },
  { href: "/stats", label: "Stats" },
  { href: "/settings", label: "Settings" },
];

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  await requireSession();
  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b border-zinc-800 bg-zinc-950/80 backdrop-blur">
        <nav className="mx-auto flex max-w-4xl flex-wrap items-center gap-x-1 gap-y-1 px-4 py-2">
          <Link href="/" className="mr-3 text-base font-semibold tracking-tight text-emerald-400">
            Recall
          </Link>
          {NAV.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="rounded-md px-2.5 py-1.5 text-sm text-zinc-300 hover:bg-zinc-800 hover:text-zinc-50 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            >
              {item.label}
            </Link>
          ))}
          <form action={logout} className="ml-auto">
            <button
              type="submit"
              className="rounded-md px-2.5 py-1.5 text-sm text-zinc-400 hover:bg-zinc-800 hover:text-zinc-50 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            >
              Logout
            </button>
          </form>
        </nav>
      </header>
      <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-6">{children}</main>
    </div>
  );
}
