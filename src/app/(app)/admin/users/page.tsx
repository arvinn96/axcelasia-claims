import { Building2, Plus } from "lucide-react";
import { getDb } from "@/db";
import { offices, users } from "@/db/schema";
import { requireAdmin } from "@/lib/auth";
import { Badge, Card, FilterPills, LinkButton, PageHeader, Table, Td } from "@/components/ui";
import { PersonCell } from "../_components/Avatar";
import { Flash } from "../_components/Flash";
import { signInStatus } from "@/lib/admin/sign-in-status";

export default async function UsersPage({ searchParams }: { searchParams: Promise<{ error?: string; ok?: string; show?: string }> }) {
  await requireAdmin();
  const sp = await searchParams;
  const db = await getDb();
  const all = await db.select().from(users).orderBy(users.name);
  const offs = await db.select({ id: offices.id, name: offices.name }).from(offices);
  const name = new Map(all.map((u) => [u.id, u.name]));
  const office = new Map(offs.map((o) => [o.id, o.name]));
  const show = sp.show === "inactive" ? "inactive" : sp.show === "all" ? "all" : "active";
  const list = all.filter((u) => (show === "all" ? true : show === "active" ? u.active : !u.active));
  const pills = [
    { key: "active", label: "Active", count: all.filter((u) => u.active).length, href: "/admin/users" },
    { key: "inactive", label: "Inactive", count: all.filter((u) => !u.active).length, href: "/admin/users?show=inactive" },
    { key: "all", label: "All", count: all.length, href: "/admin/users?show=all" },
  ];
  return (
    <>
      <PageHeader
        title="People"
        subtitle="Everyone who can sign in, what they can access and who they report to."
        actions={
          <>
            <LinkButton href="/admin/users/offices" variant="secondary" icon={Building2}>Offices</LinkButton>
            <LinkButton href="/admin/users/new" icon={Plus}>New person</LinkButton>
          </>
        }
      />
      <Flash error={sp.error} ok={sp.ok} />
      <Card flush title="People" description="Administrators manage set-up; finance processes and bills claims. Everyone can claim. Open a person to reset their password." actions={<FilterPills items={pills} active={show} />}>
        <Table
          head={[
            "Name",
            { label: "Username", className: "hidden sm:table-cell" },
            { label: "Title", className: "hidden lg:table-cell" },
            "Access",
            { label: "Reports to", className: "hidden md:table-cell" },
            { label: "Status", className: "hidden sm:table-cell" },
            { label: "", className: "w-px" },
          ]}
          empty="Nobody here."
        >
          {list.map((u) => (
            <tr key={u.id} className="hover:bg-slate-50/60 [&>td]:align-middle">
              <Td>
                <PersonCell name={u.name} secondary={u.email ?? undefined} href={`/admin/users/${u.id}`} muted={!u.active} />
              </Td>
              <Td className="hidden sm:table-cell">
                {u.username ? <span className="font-mono text-[13px] text-slate-800">{u.username}</span> : <span className="text-xs text-slate-400">–</span>}
              </Td>
              <Td className="hidden lg:table-cell">
                <div className="text-slate-700">{u.title ?? "–"}</div>
                <div className="text-xs text-slate-500">
                  {[u.grade ? `Grade ${u.grade}` : null, u.baseOfficeId ? office.get(u.baseOfficeId) : null].filter(Boolean).join(" · ")}
                </div>
              </Td>
              <Td>
                <div className="flex flex-wrap gap-1">
                  {u.isAdmin ? <Badge color="purple">Admin</Badge> : null}
                  {u.isFinance ? <Badge color="blue">Finance</Badge> : null}
                  {u.isPayroll ? <Badge color="green">Payroll</Badge> : null}
                  {!u.isAdmin && !u.isFinance && !u.isPayroll ? <span className="text-xs text-slate-400">Staff</span> : null}
                </div>
              </Td>
              <Td className="hidden text-slate-700 md:table-cell">{u.reportsToId ? name.get(u.reportsToId) : <span className="text-slate-400">–</span>}</Td>
              <Td className="hidden sm:table-cell">
                <div className="flex flex-wrap gap-1">
                  <Badge color={u.active ? "green" : "gray"} dot>{u.active ? "Active" : "Inactive"}</Badge>
                  {u.active ? (() => { const s = signInStatus(u); return s.label === "Own password" ? null : <Badge color={s.color} dot>{s.label}</Badge>; })() : null}
                </div>
              </Td>
              <Td className="text-right">
                <LinkButton href={`/admin/users/${u.id}`} variant="secondary" size="sm">Open</LinkButton>
              </Td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
