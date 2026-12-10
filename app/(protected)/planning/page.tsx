import { notFound } from "next/navigation";
import { PlanningWorkspace } from "@/components/workbench/planning-workspace";
import { workbenchEnabled } from "@/lib/workbench";

export const dynamic = "force-dynamic";

/** The Workbench Planning Desk. Not part of v4.0, so it does not exist with the flag off. */
export default async function PlanningPage({
  searchParams
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!workbenchEnabled()) notFound();
  return <PlanningWorkspace params={await searchParams} />;
}
