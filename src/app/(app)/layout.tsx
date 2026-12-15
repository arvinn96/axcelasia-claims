import { requireUser } from "@/lib/auth";
import { AppShell } from "@/components/AppShell";

/** Every signed-in page lives under this group and gets the navigation. */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  return <AppShell user={user}>{children}</AppShell>;
}
