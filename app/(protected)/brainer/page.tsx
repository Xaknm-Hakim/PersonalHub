import { notFound } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { BrainerWorkspace } from "@/components/workbench/brainer-workspace";
import { loadBrainerData } from "@/features/brainer/service";
import { workbenchEnabled } from "@/lib/workbench";

export default async function BrainerPage() {
  // Brainer ships behind the Workbench flag, like the rest of v5.
  if (!workbenchEnabled()) notFound();
  const { items, today } = await loadBrainerData();
  return (
    <>
      <PageHeader
        title="Brainer"
        description="Open tasks and assignments sorted by urgency and importance. Drag to change priority. The due date never moves."
      />
      <BrainerWorkspace items={items} today={today} />
    </>
  );
}
