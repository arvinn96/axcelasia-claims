import { desc, eq, and, isNull } from "drizzle-orm";
import { Bell, CheckCheck } from "lucide-react";
import { getDb } from "@/db";
import { notifications } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { PageHeader, Card, Button, LinkButton, EmptyState, cx } from "@/components/ui";
import { fmtTimestamp } from "@/lib/timestamps";
import { revalidatePath } from "next/cache";

async function markAllRead() {
  "use server";
  const user = await requireUser();
  const db = await getDb();
  await db.update(notifications).set({ readAt: new Date() }).where(and(eq(notifications.userId, user.id), isNull(notifications.readAt)));
  revalidatePath("/notifications");
}

export default async function NotificationsPage() {
  const user = await requireUser();
  const db = await getDb();
  const rows = await db.select().from(notifications).where(eq(notifications.userId, user.id)).orderBy(desc(notifications.createdAt)).limit(100);
  const unread = rows.filter((n) => !n.readAt).length;
  return (
    <>
      <PageHeader
        title="Notifications"
        subtitle={rows.length ? (unread ? `${unread} unread` : "You are all caught up.") : undefined}
        actions={
          unread ? (
            <form action={markAllRead}>
              <Button variant="secondary" icon={CheckCheck}>Mark all as read</Button>
            </form>
          ) : null
        }
      />
      {rows.length === 0 ? (
        <EmptyState icon={Bell} title="No notifications yet" action={<LinkButton href="/claims" variant="secondary">Go to my claims</LinkButton>}>
          You are told here when a claim is approved, returned or paid, and when something waits for you.
        </EmptyState>
      ) : (
        <Card flush>
          <ul className="divide-y divide-slate-100">
            {rows.map((n) => {
              const isNew = !n.readAt;
              return (
                <li key={n.id} className={cx("flex flex-wrap items-start gap-x-3 gap-y-2 px-4 py-3.5 sm:flex-nowrap sm:px-5", isNew && "bg-brand-50/40")}>
                  <span className="mt-1.5 flex w-2 shrink-0 justify-center" aria-hidden="true">
                    {isNew ? <span className="h-2 w-2 rounded-full bg-brand-600" /> : null}
                  </span>
                  <div className="min-w-0 flex-1 basis-56">
                    <p className={cx("text-sm", isNew ? "font-medium text-slate-900" : "text-slate-600")}>
                      {isNew ? <span className="sr-only">New: </span> : null}
                      {n.message}
                    </p>
                    <p className="num mt-0.5 text-xs text-slate-500">
                      <time dateTime={n.createdAt.toISOString()}>{fmtTimestamp(n.createdAt)}</time>
                    </p>
                  </div>
                  {n.link ? (
                    <LinkButton href={n.link} size="sm" variant="secondary" className="ml-5 sm:ml-0">
                      Open
                    </LinkButton>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </Card>
      )}
    </>
  );
}
