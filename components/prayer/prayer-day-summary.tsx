import {
  prayerKeys,
  prayerLabels,
  type PrayerStatus
} from "@/lib/prayer/prayers";

const statusWord: Record<PrayerStatus, string> = {
  done: "Done",
  made_up: "Made up",
  debt: "In debt",
  open: "Not ticked"
};

/**
 * Read-only prayer status for one Calendar day. Ticking happens on the Self page.
 * A collapsed disclosure keeps the day cell small.
 */
export function PrayerDaySummary({
  summary
}: {
  summary:
    | {
        done: number;
        debt: number;
        madeUp: number;
        prayers: Record<string, PrayerStatus>;
      }
    | undefined;
}) {
  const done = summary ? summary.done + summary.madeUp : 0;
  const debt = summary?.debt ?? 0;
  const label = summary
    ? `Prayers ${done} of ${prayerKeys.length}${debt ? `, ${debt} in debt` : ""}`
    : "Prayers not tracked";
  return (
    <details className="group rounded-md border bg-card text-xs">
      <summary className="flex min-h-9 cursor-pointer list-none items-center justify-between gap-2 px-2 py-1 font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <span>{label}</span>
        <span
          aria-hidden="true"
          className="transition-transform group-open:rotate-180"
        >
          ▾
        </span>
      </summary>
      {summary ? (
        <ul className="space-y-1 px-2 pb-2">
          {prayerKeys.map((prayer) => (
            <li key={prayer} className="flex justify-between gap-2">
              <span>{prayerLabels[prayer]}</span>
              <span className="text-muted-foreground">
                {statusWord[summary.prayers[prayer] ?? "open"]}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="px-2 pb-2 text-muted-foreground">
          Nothing is recorded for this day.
        </p>
      )}
    </details>
  );
}
