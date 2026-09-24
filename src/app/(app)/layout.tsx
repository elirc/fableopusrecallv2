import Link from "next/link";
import { ThemeToggle } from "@/components/ThemeToggle";
import { logout } from "@/lib/actions/auth";
import { requireSession } from "@/lib/auth";

// 24x24 stroke icon paths; below 640px the nav shows only these.
const ICONS = {
  dashboard: "M3 12l9-8 9 8M5 10v10h5v-6h4v6h5V10",
  review: "M4 4h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4zM18 8h2v12a2 2 0 0 1-2 2H8M8 10l2 2 4-4",
  tracks: "M4 6h16M4 12h16M4 18h10",
  stats: "M4 20V10M10 20V4M16 20v-7M22 20H2",
  settings:
    "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-2.9-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.7 1.7 0 0 0 3.1 14H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.2-2.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.7 1.7 0 0 0 10 3.1V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 2.9 1.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0 1.2 2.9H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z",
  cards: "M4 5h16v14H4zM4 10h16M9 10v9",
  logout: "M15 4h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-4M10 17l5-5-5-5M15 12H3",
} as const;

const NAV: { href: string; label: string; icon: keyof typeof ICONS }[] = [
  { href: "/", label: "Dashboard", icon: "dashboard" },
  { href: "/review", label: "Review", icon: "review" },
  { href: "/tracks", label: "Tracks", icon: "tracks" },
  { href: "/cards", label: "Cards", icon: "cards" },
  { href: "/stats", label: "Stats", icon: "stats" },
  { href: "/settings", label: "Settings", icon: "settings" },
];

function Icon({ name }: { name: keyof typeof ICONS }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="h-5 w-5 sm:hidden"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={ICONS[name]} />
    </svg>
  );
}

const ITEM =
  "flex items-center rounded-md p-2 text-sm text-muted hover:bg-surface-2 hover:text-fg focus:outline-none focus:ring-2 focus:ring-emerald-500 sm:px-2.5 sm:py-1.5";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  await requireSession();
  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-20 border-b border-line bg-bg/80 pt-[env(safe-area-inset-top)] backdrop-blur">
        <nav className="mx-auto flex max-w-4xl items-center gap-x-0.5 px-2 py-1.5 sm:gap-x-1 sm:px-4 sm:py-2">
          <Link href="/" className="mr-1 px-1 text-base font-semibold tracking-tight text-accent sm:mr-3">
            Recall
          </Link>
          {NAV.map((item) => (
            <Link key={item.href} href={item.href} aria-label={item.label} title={item.label} className={ITEM}>
              <Icon name={item.icon} />
              <span className="hidden sm:inline">{item.label}</span>
            </Link>
          ))}
          <div className="ml-auto flex items-center gap-x-0.5 sm:gap-x-1">
            <ThemeToggle />
            <form action={logout}>
              <button type="submit" aria-label="Logout" title="Logout" className={ITEM}>
                <Icon name="logout" />
                <span className="hidden sm:inline">Logout</span>
              </button>
            </form>
          </div>
        </nav>
      </header>
      <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-6">{children}</main>
    </div>
  );
}
