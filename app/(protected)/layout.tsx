import { AppShell } from "@/components/app-shell";
import { WorkbenchShell } from "@/components/workbench/workbench-shell";
import { requireOwnerSession } from "@/lib/auth/web-session";
import { workbenchEnabled } from "@/lib/workbench";

export default async function ProtectedLayout({
  children
}: Readonly<{ children: React.ReactNode }>) {
  await requireOwnerSession();
  if (workbenchEnabled()) {
    return <WorkbenchShell>{children}</WorkbenchShell>;
  }
  return <AppShell>{children}</AppShell>;
}
