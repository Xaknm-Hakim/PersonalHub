-- Daily prayer tracker. A new table only: no existing data is changed.
-- A row exists once a prayer is ticked (completedAt), or once its window closes
-- unticked (debtAt). madeUpAt is set when the owner makes a debt up.

-- CreateTable
CREATE TABLE "PrayerRecord" (
    "id" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "prayer" TEXT NOT NULL,
    "completedAt" TIMESTAMP(3),
    "debtAt" TIMESTAMP(3),
    "madeUpAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PrayerRecord_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PrayerRecord_date_prayer_key" ON "PrayerRecord"("date", "prayer");

-- CreateIndex
CREATE INDEX "PrayerRecord_debtAt_madeUpAt_idx" ON "PrayerRecord"("debtAt", "madeUpAt");
