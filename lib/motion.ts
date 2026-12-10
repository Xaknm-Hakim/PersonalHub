/**
 * Motion preference for the v5 Workbench, stored per browser (never synced).
 * "system" follows prefers-reduced-motion, "standard" always animates, and
 * "off" disables motion. Unknown or missing values resolve to "system", which
 * is the safe default.
 */
export const motionPreferences = ["system", "standard", "off"] as const;
export type MotionPreference = (typeof motionPreferences)[number];

export function parseMotionPreference(value: unknown): MotionPreference {
  return (motionPreferences as readonly unknown[]).includes(value)
    ? (value as MotionPreference)
    : "system";
}

/** Durations in milliseconds. Must match the tokens in app/globals.css. */
export const motionDurations = {
  fast: 110,
  base: 165,
  slow: 200,
  enter: 240
} as const;
