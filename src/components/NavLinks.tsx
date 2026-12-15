"use client";
/**
 * Sidebar navigation with icons. On small screens the sidebar is hidden and opened from the top bar's Menu button.
 * The page you are on is highlighted (longest matching link wins).
 */
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import {
  BadgeCheck,
  Bell,
  BookOpen,
  Briefcase,
  Building2,
  CalendarDays,
  ChartColumn,
  ClipboardCheck,
  Eye,
  FilePlus2,
  FileSpreadsheet,
  HandCoins,
  House,
  Inbox,
  Landmark,
  Mail,
  MapPin,
  Menu,
  Percent,
  Plug,
  Receipt,
  ScrollText,
  Settings,
  Tags,
  Users,
  Wallet,
  X,
  type LucideIcon,
} from "lucide-react";

export const NAV_ICONS = {
  home: House,
  claims: Receipt,
  newClaim: FilePlus2,
  inbox: Inbox,
  siteVisits: MapPin,
  advances: Wallet,
  approvals: ClipboardCheck,
  team: Users,
  recovery: ChartColumn,
  bill: FileSpreadsheet,
  billing: Landmark,
  gl: BookOpen,
  advancesPay: HandCoins,
  processed: BadgeCheck,
  jobs: Briefcase,
  clients: Building2,
  categories: Tags,
  policy: ScrollText,
  rates: Percent,
  org: Building2,
  integrations: Plug,
  settings: Settings,
  holidays: CalendarDays,
  users: Users,
  email: Mail,
  audit: ScrollText,
  views: Eye,
  bell: Bell,
} satisfies Record<string, LucideIcon>;
export type NavIcon = keyof typeof NAV_ICONS;
export type NavItem = { href: string; label: string; icon: NavIcon; badge?: number };
export type NavGroup = { title: string; items: NavItem[] };

function Links({ groups, onNavigate }: { groups: NavGroup[]; onNavigate?: () => void }) {
  const path = usePathname() ?? "/";
  const all = groups.flatMap((g) => g.items.map((i) => i.href));
  const active = all
    .filter((h) => (h === "/" ? path === "/" : path === h || path.startsWith(h + "/")))
    .sort((a, b) => b.length - a.length)[0];
  return (
    <nav className="space-y-5 px-3 py-4 text-sm" aria-label="Main">
      {groups.map((g) => (
        <div key={g.title}>
          <div className="px-2.5 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">{g.title}</div>
          <ul className="space-y-0.5">
            {g.items.map((i) => {
              const on = i.href === active;
              const I = NAV_ICONS[i.icon];
              return (
                <li key={i.href}>
                  <Link
                    href={i.href}
                    onClick={onNavigate}
                    aria-current={on ? "page" : undefined}
                    className={
                      "group flex items-center gap-2.5 rounded-lg px-2.5 py-[7px] " +
                      (on ? "bg-brand-50 font-semibold text-brand-700" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900")
                    }
                  >
                    <I className={"h-4 w-4 shrink-0 " + (on ? "text-brand-600" : "text-slate-400 group-hover:text-slate-600")} aria-hidden="true" />
                    <span className="truncate">{i.label}</span>
                    {i.badge ? <span className="num ml-auto rounded-full bg-brand-600 px-1.5 py-px text-[11px] font-semibold text-white">{i.badge}</span> : null}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

/** Desktop sidebar body (the brand block is passed in from the server). */
export function NavLinks({ groups }: { groups: NavGroup[] }) {
  return <Links groups={groups} />;
}

/** Menu button + slide-in drawer for small screens. */
export function MobileNav({ groups, brand }: { groups: NavGroup[]; brand: ReactNode }) {
  const [open, setOpen] = useState(false);
  const drawer = useRef<HTMLDialogElement>(null);
  const drawerId = useId();
  const path = usePathname();
  const close = () => drawer.current?.close();
  useEffect(() => { drawer.current?.close(); }, [path]);
  useEffect(() => {
    if (!open) return;
    const desktop = window.matchMedia("(min-width: 64rem)");
    const closeOnDesktop = (event: MediaQueryListEvent) => {
      if (event.matches) drawer.current?.close();
    };
    desktop.addEventListener("change", closeOnDesktop);
    return () => desktop.removeEventListener("change", closeOnDesktop);
  }, [open]);
  return (
    <>
      <button
        type="button"
        onClick={() => {
          drawer.current?.showModal();
          setOpen(true);
        }}
        className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 lg:hidden"
        aria-label="Open menu"
        aria-haspopup="dialog"
        aria-controls={drawerId}
        aria-expanded={open}
      >
        <Menu className="h-5 w-5" aria-hidden="true" />
      </button>
      <dialog
        ref={drawer}
        id={drawerId}
        aria-label="Menu"
        className="fixed inset-y-0 right-auto left-0 m-0 h-dvh max-h-none w-72 max-w-[85vw] overflow-hidden bg-white shadow-xl backdrop:bg-slate-900/40"
        onClose={() => setOpen(false)}
        onClick={(event) => {
          if (event.target === event.currentTarget) close();
        }}
      >
        <div className="flex h-full flex-col">
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
            {brand}
            <button type="button" autoFocus onClick={close} className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100" aria-label="Close menu">
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            <Links groups={groups} onNavigate={close} />
          </div>
        </div>
      </dialog>
    </>
  );
}
