import { notFound } from "next/navigation";
import { InspectorLayout } from "@/components/workbench/inspector-layout";
import { InboxQuickCreate } from "@/components/workbench/inbox-quick-create";
import { WorkbenchSection } from "@/components/workbench/workbench-row";
import { PageHeader } from "@/components/page-header";
import { inboxTaskRows } from "@/features/planning/inbox-query";
import { workbenchEnabled } from "@/lib/workbench";
import { inspectHref } from "@/lib/workbench-context";

export const dynamic = "force-dynamic";

export default async function InboxPage({
  searchParams
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!workbenchEnabled()) notFound();
  const params = await searchParams;
  const tasks = await inboxTaskRows();
  return (
    <>
      <PageHeader
        title="Inbox"
        description="Open tasks with no start or due date."
      />
      <InspectorLayout base="/inbox" params={params}>
        <InboxQuickCreate />
        <WorkbenchSection
          id="inbox-list"
          title="To triage"
          empty="Inbox is clear."
          rows={tasks.map((t) => ({
            id: t.id,
            title: t.title,
            priority: t.priority,
            href: inspectHref("/inbox", params, t.id),
            completableTask: true
          }))}
        />
      </InspectorLayout>
    </>
  );
}
