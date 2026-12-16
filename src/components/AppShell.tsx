import Link from "next/link";
import type { ReactNode } from "react";
import { and, eq, isNull, sql, inArray } from "drizzle-orm";
import { Bell, KeyRound, LogOut } from "lucide-react";
import { getDb } from "@/db";
import { attachments, jobCodeMembers, notifications, users, type User } from "@/db/schema";
import { signOutAction } from "@/app/login/actions";
import { MobileNav, NavLinks, type NavGroup } from "./NavLinks";
import { getOrganisation, logoUrl } from "@/lib/organisation";

/** Navigation for every module, grouped by what the person is doing. Each module owns the pages under its own paths. */
export async function AppShell({ user, children }: { user: User; children: ReactNode }) {
  const db = await getDb();
  const count = async (q: Promise<Array<{ n: number }>>) => (await q)[0]?.n ?? 0;
  const [approverJobs, leadJobs, reports, unread, inbox] = await Promise.all([
    count(db.select({ n: sql<number>`count(*)::int` }).from(jobCodeMembers).where(and(eq(jobCodeMembers.userId, user.id), inArray(jobCodeMembers.role, ["approver", "lead"])))),
    count(db.select({ n: sql<number>`count(*)::int` }).from(jobCodeMembers).where(and(eq(jobCodeMembers.userId, user.id), eq(jobCodeMembers.role, "lead")))),
    count(db.select({ n: sql<number>`count(*)::int` }).from(users).where(eq(users.reportsToId, user.id))),
    count(db.select({ n: sql<number>`count(*)::int` }).from(notifications).where(and(eq(notifications.userId, user.id), isNull(notifications.readAt)))),
    count(db.select({ n: sql<number>`count(*)::int` }).from(attachments).where(and(eq(attachments.uploaderId, user.id), eq(attachments.status, "unsorted"), isNull(attachments.claimId)))),
  ]);
  const org = await getOrganisation(db);

  const groups: NavGroup[] = [
    {
      title: "My claims",
      items: [
        { href: "/", label: "Home", icon: "home" },
        { href: "/claims", label: "My claims", icon: "claims" },
        { href: "/claims/new", label: "New claim", icon: "newClaim" },
        { href: "/claims/inbox", label: "Upload inbox", icon: "inbox", badge: inbox || undefined },
        { href: "/site-visits", label: "Site visits", icon: "siteVisits" },
        { href: "/advances", label: "My advances", icon: "advances" },
      ],
    },
  ];
  if (approverJobs > 0 || reports > 0) {
    const items: NavGroup["items"] = [
      { href: "/approvals", label: "Waiting for me", icon: "approvals" },
      { href: "/approvals/team", label: "My team", icon: "team" },
    ];
    // Engagement leads see recovery for their own job codes (finance users get it in the Finance group).
    if (leadJobs > 0 && !user.isFinance && !user.isAdmin) items.push({ href: "/finance/recovery", label: "My jobs' recovery", icon: "recovery" });
    groups.push({ title: "Approvals", items });
  }
  if (user.isFinance || user.isAdmin)
    groups.push({
      title: "Finance",
      items: [
        { href: "/finance", label: "Ready to bill", icon: "bill" },
        { href: "/finance/billing", label: "Billing records", icon: "billing" },
        { href: "/finance/recovery", label: "Recovery", icon: "recovery" },
        { href: "/finance/gl-export", label: "GL export", icon: "gl" },
        { href: "/finance/advances", label: "Staff advances", icon: "advancesPay" },
      ],
    });
  if (user.isPayroll || user.isAdmin) {
    groups.push({ title: "Payroll", items: [{ href: "/processing", label: "Claim payments", icon: "processed" }] });
  }
  if (user.isAdmin) {
    groups.push({
      title: "Set-up",
      items: [
        { href: "/admin/clients", label: "Clients", icon: "clients" },
        { href: "/admin/job-codes", label: "Job codes", icon: "jobs" },
        { href: "/admin/users", label: "People", icon: "users" },
        { href: "/admin/policy", label: "Staff policy", icon: "policy" },
        { href: "/admin/categories", label: "Categories and GL", icon: "categories" },
        { href: "/admin/rates", label: "Client billing rates", icon: "rates" },
      ],
    });
    groups.push({
      title: "System",
      items: [
        { href: "/admin/settings", label: "Settings", icon: "settings" },
        { href: "/admin/holidays", label: "Public holidays", icon: "holidays" },
        { href: "/admin/integrations", label: "Integrations", icon: "integrations" },
        { href: "/admin/organisation", label: "Company profile", icon: "org" },
        { href: "/admin/emails", label: "Email log", icon: "email" },
        { href: "/admin/audit", label: "Audit log", icon: "audit" },
        { href: "/admin/views", label: "Who viewed what", icon: "views" },
      ],
    });
  }

  const brand = (
    <Link href="/" className="flex min-w-0 items-center gap-2 sm:gap-3">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={logoUrl(org)} alt={org.companyName} className="h-8 w-auto min-w-0 max-w-[9rem] object-contain object-left" />
      <span className="hidden shrink-0 border-l border-slate-200 pl-2 text-[13px] font-semibold text-slate-500 min-[360px]:inline sm:pl-3">Claims</span>
    </Link>
  );
  const initials = user.name
    .split(" ")
    .map((p) => p[0])
    .slice(0, 2)
    .join("");

  return (
    <div className="flex min-h-screen">
      <a href="#main-content" className="sr-only z-50 rounded-lg bg-brand-700 px-4 py-2 text-white focus:not-sr-only focus:fixed focus:top-3 focus:left-3">Skip to content</a>
      <aside className="hidden w-64 shrink-0 border-r border-slate-200 bg-white lg:block">
        <div className="sticky top-0 flex max-h-screen flex-col">
          <div className="flex h-16 shrink-0 items-center border-b border-slate-100 px-5">{brand}</div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            <NavLinks groups={groups} />
          </div>
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center gap-2 border-b border-slate-200 bg-white/90 px-4 backdrop-blur sm:gap-3 sm:px-6">
          <MobileNav groups={groups} brand={brand} />
          <div className="min-w-0 lg:hidden">{brand}</div>
          <div className="ml-auto flex shrink-0 items-center gap-1.5">
            <Link href="/notifications" className="relative inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900" aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}>
              <Bell className="h-5 w-5" aria-hidden="true" />
              {unread > 0 ? (
                <span className="num absolute -right-0.5 -top-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-accent-600 px-1 text-[10px] font-semibold text-white ring-2 ring-white">{unread > 99 ? "99+" : unread}</span>
              ) : null}
            </Link>
            <div className="mx-1.5 hidden h-6 w-px bg-slate-200 sm:block" />
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-brand-600 text-xs font-semibold text-white" aria-hidden="true">
                {initials}
              </span>
              <span className="hidden max-w-40 leading-tight sm:block lg:max-w-52">
                <span className="block truncate text-sm font-medium text-slate-900">{user.name}</span>
                <span className="block truncate text-xs text-slate-500">{user.title}</span>
              </span>
            </div>
            <Link href="/set-password" className="ml-1 inline-flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-sm font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-900" aria-label="Change password" title="Change password">
              <KeyRound className="h-4 w-4" aria-hidden="true" />
              <span className="hidden lg:inline">Change password</span>
            </Link>
            <form action={signOutAction}>
              <button className="inline-flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-sm font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-900" aria-label="Sign out" title="Sign out">
                <LogOut className="h-4 w-4" aria-hidden="true" />
                <span className="hidden sm:inline">Sign out</span>
              </button>
            </form>
          </div>
        </header>
        <main id="main-content" tabIndex={-1} className="mx-auto w-full min-w-0 max-w-[90rem] flex-1 scroll-mt-20 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">{children}</main>
      </div>
    </div>
  );
}
