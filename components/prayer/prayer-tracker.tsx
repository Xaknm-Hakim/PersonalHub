"use client";

import { useState, useTransition } from "react";
import {
  makeUpDebtAction,
  setPrayerDoneAction
} from "@/features/prayers/actions";
import { Button } from "@/components/ui/button";
import {
  prayerKeys,
  prayerLabels,
  type PrayerKey,
  type PrayerStatus,
  type WindowState
} from "@/lib/prayer/prayers";

export type TrackerSlot = {
  prayer: PrayerKey;
  state: WindowState;
  status: PrayerStatus;
};
export type TrackerDebt = { id: string; date: string; prayer: PrayerKey };

const dayLabel = (dayKey: string) =>
  new Date(`${dayKey}T00:00:00Z`).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC"
  });

function slotText(slot: TrackerSlot) {
  if (slot.status === "done") return "Done";
  if (slot.status === "made_up") return "Made up";
  if (slot.status === "debt") return "In debt";
  if (slot.state === "upcoming") return "Not yet";
  if (slot.state === "open") return "Open";
  if (slot.state === "closed") return "Window closed";
  return "No timetable";
}

/** Five large tick rows for the active day, then the Debt list. Built thumb first. */
export function PrayerTracker({
  day,
  slots,
  debts,
  trackingOn,
  timetableCovers
}: {
  day: string;
  slots: TrackerSlot[];
  debts: TrackerDebt[];
  trackingOn: boolean;
  timetableCovers: boolean;
}) {
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const doneCount = slots.filter(
    (s) => s.status === "done" || s.status === "made_up"
  ).length;

  const run = (action: () => Promise<{ ok: boolean; message?: string }>) =>
    startTransition(async () => {
      const result = await action();
      setMessage(
        result.ok ? null : (result.message ?? "Could not save. Try again.")
      );
    });

  return (
    <div className="space-y-8 pb-8">
      <section aria-labelledby="today-prayers" className="space-y-3">
        <div className="flex items-baseline justify-between gap-3">
          <h2 id="today-prayers" className="font-display text-lg font-medium">
            Today&apos;s prayers
          </h2>
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {doneCount} of {prayerKeys.length} done
          </p>
        </div>
        <p className="text-xs text-muted-foreground">{dayLabel(day)}</p>

        {!timetableCovers ? (
          <p
            role="status"
            className="rounded-md border p-3 text-sm text-muted-foreground"
          >
            No prayer timetable covers this day yet. Windows cannot close, so no
            debt is created.
          </p>
        ) : null}
        {!trackingOn ? (
          <p
            role="status"
            className="rounded-md border p-3 text-sm text-muted-foreground"
          >
            Debt tracking has not started. Ticks still save.
          </p>
        ) : null}

        <ul className="space-y-2">
          {slots.map((slot) => {
            const done = slot.status === "done";
            const inDebt = slot.status === "debt";
            // A tick is possible while the window is open. Untick is also allowed while open.
            const disabled =
              inDebt ||
              slot.status === "made_up" ||
              pending ||
              slot.state !== "open";
            const enabledForUntick = done && slot.state === "open";
            return (
              <li key={slot.prayer}>
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={done}
                  aria-label={`${prayerLabels[slot.prayer]}, ${slotText(slot)}`}
                  disabled={disabled && !enabledForUntick}
                  onClick={() =>
                    run(() => setPrayerDoneAction(day, slot.prayer, !done))
                  }
                  className={
                    "flex min-h-14 w-full items-center gap-4 rounded-xl border px-4 py-3 text-left transition-colors " +
                    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 " +
                    (done
                      ? "border-primary bg-primary/10"
                      : "bg-card hover:bg-accent/40")
                  }
                >
                  <span
                    aria-hidden="true"
                    className={
                      "flex size-7 shrink-0 items-center justify-center rounded-md border-2 text-sm " +
                      (done
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-muted-foreground/60")
                    }
                  >
                    {done ? "✓" : ""}
                  </span>
                  <span className="flex-1">
                    <span className="block text-base font-medium">
                      {prayerLabels[slot.prayer]}
                    </span>
                    <span className="block text-sm text-muted-foreground">
                      {slotText(slot)}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        {message ? (
          <p role="status" className="text-sm text-destructive">
            {message}
          </p>
        ) : null}
      </section>

      <section aria-labelledby="debt-heading" className="space-y-3">
        <div className="flex items-baseline justify-between gap-3">
          <h2 id="debt-heading" className="font-display text-lg font-medium">
            Debt
          </h2>
          <p className="text-sm text-muted-foreground">
            {debts.length === 0 ? "Nothing owed" : `${debts.length} to make up`}
          </p>
        </div>
        {debts.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No missed prayers. A prayer lands here only when its window closes
            unticked.
          </p>
        ) : (
          <ul className="space-y-2">
            {debts.map((debt) => (
              <li
                key={debt.id}
                className="flex min-h-14 items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3"
              >
                <span>
                  <span className="block font-medium">
                    {prayerLabels[debt.prayer]}
                  </span>
                  <span className="block text-sm text-muted-foreground">
                    {dayLabel(debt.date)}
                  </span>
                </span>
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11 min-w-28"
                  disabled={pending}
                  aria-label={`Mark ${prayerLabels[debt.prayer]} from ${dayLabel(debt.date)} as made up`}
                  onClick={() => run(() => makeUpDebtAction(debt.id))}
                >
                  Made up
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
