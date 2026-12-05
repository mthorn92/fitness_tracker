import { parseIsoDate } from "@/lib/format";

/** Anchor burn for the early log and the Fixed 2,800 deficit line. Display only. */
export const ANCHOR_TDEE_KCAL = 2800;

/** Log days at or before this stay on the anchor. Day 21 is 29 Nov 2026 when day 1 is 9 Nov. */
export const BLEND_FLAT_DAYS = 21;

/** Days 22–27 ramp from the anchor to the calculated maintenance. Day 28 is fully calculated. */
export const BLEND_RAMP_DAYS = 7;

/**
 * Blend weight for a 1-based log day.
 * 0 through day 21, `(day − 21) / 7` for days 22–27, and 1 from day 28.
 */
export function maintenanceBlendWeight(logDay: number): number {
  if (!Number.isFinite(logDay) || logDay <= BLEND_FLAT_DAYS) return 0;
  if (logDay >= BLEND_FLAT_DAYS + BLEND_RAMP_DAYS) return 1;
  return (logDay - BLEND_FLAT_DAYS) / BLEND_RAMP_DAYS;
}

/**
 * Maintenance used for the energy line and each day's Daily estimate.
 * Missing or non-finite calculated TDEE stays on the 2,800 anchor.
 */
export function blendedMaintenance(logDay: number, calculated: number | null | undefined): number {
  if (calculated == null || !Number.isFinite(calculated)) return ANCHOR_TDEE_KCAL;
  const weight = maintenanceBlendWeight(logDay);
  return (1 - weight) * ANCHOR_TDEE_KCAL + weight * calculated;
}

/**
 * Half-width of the 1 SD band. Hidden (null) when the blend weight is 0
 * or the regression standard error is missing.
 */
export function blendedBandHalfWidth(logDay: number, se: number | null | undefined): number | null {
  const weight = maintenanceBlendWeight(logDay);
  if (weight === 0 || se == null || !Number.isFinite(se)) return null;
  return weight * se;
}

/** 1-based log day. Day 1 is `startDate`. */
export function logDayNumber(startDate: string, date: string): number {
  const start = parseIsoDate(startDate).getTime();
  const end = parseIsoDate(date).getTime();
  return Math.round((end - start) / 86_400_000) + 1;
}

/** Legend text for the unblended comparison line. */
export function fixedChartLabel(kcal = ANCHOR_TDEE_KCAL): string {
  return `Fixed ${kcal.toLocaleString("en-AU")}`;
}
