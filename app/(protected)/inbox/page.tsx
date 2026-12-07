import { notFound } from "next/navigation";
import { InboxQuickCreate } from "@/components/workbench/inbox-quick-create";
import { WorkbenchUndoProvider } from "@/components/workbench/undo-toast";
import { WorkbenchSection } from "@/components/workbench/workbench-row";
import { PageHeader } from "@/components/page-header";
import { inboxTaskRows } from "@/features/planning/inbox-query";
import { workbenchEnabled } from "@/lib/workbench";

export const dynamic = "force-dynamic";

export default async function InboxPage() {
  if (!workbenchEnabled()) notFound();
  const tasks = await inboxTaskRows();
  return (
    <WorkbenchUndoProvider>
      <>
        <PageHeader
          title="Inbox"
          description="Open tasks with no start or due date."
        />
        <InboxQuickCreate />
        <WorkbenchSection
          id="inbox-list"
          title="To triage"
          empty="Inbox is clear."
          rows={tasks.map((t) => ({
            id: t.id,
            title: t.title,
            priority: t.priority,
            href: `/tasks?edit=${t.id}`,
            completableTask: true
          }))}
        />
      </>
    </WorkbenchUndoProvider>
  );
}
