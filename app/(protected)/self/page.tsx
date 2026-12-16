import { notFound } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { PrayerTracker } from "@/components/prayer/prayer-tracker";
import { loadSelf } from "@/features/prayers/service";
import { workbenchEnabled } from "@/lib/workbench";

export const dynamic = "force-dynamic";

export default async function SelfPage() {
  // The prayer tracker ships behind the Workbench flag, like the rest of v5.
  if (!workbenchEnabled()) notFound();
  const data = await loadSelf();
  return (
    <>
      <PageHeader
        title="Self"
        description="Tick each daily prayer as you pray it. A prayer left unticked when its window closes moves to Debt."
      />
      <PrayerTracker
        day={data.day}
        slots={data.slots}
        debts={data.debts}
        trackingOn={data.trackingOn}
        timetableCovers={data.timetableCovers}
      />
    </>
  );
}
