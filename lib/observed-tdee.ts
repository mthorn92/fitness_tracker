import { formatNumber, shiftIsoDate } from "@/lib/format";
import { KCAL_PER_KG } from "@/lib/deficit";

/** Trailing window for eaten, weight, WHOOP, and exercise averages. */
export const TDEE_WINDOW_DAYS = 21;

/** Minimum daily weight readings in the window for regression TDEE. */
export const TDEE_MIN_WEIGHT_POINTS = 14;

export type ObservedTdeeDay = {
  date: string;
  /** Food kcal that count. Null when the day has no eaten food (plans stay out). */
  kcal: number | null;
  weight_kg?: number | null;
  whoop_burn_kcal: number | null;
  cycle_closed?: boolean | null;
  complete?: boolean;
  /** Sum of that day's exercise kcal (internal dashboard field). */
  exercise_kcal?: number;
};

export type ObservedTdeeWeight = {
  date: string;
  kg: number;
};

export type ObservedTdeePoint = {
  date: string;
  /** Day of month, for the x-axis. */
  label: string;
  /** Rolling 21-day maintenance TDEE (OLS weight trend). */
  maintenance: number | null;
  /** ±1σ band half-width from the window regression (SE of maintenance TDEE). */
  maintenanceSe: number | null;
  eatenAvg: number | null;
  whoopAvg: number | null;
  /** whoop_burn_kcal on D when that cycle is closed. */
  whoopDaily: number | null;
};

export type ObservedTdeeLatest = {
  date: string;
  /** Raw maintenance TDEE before display rounding. */
  tdee: number;
  /** Two-sided 95% interval from the weight-slope regression. */
  tdeeLow: number;
  tdeeHigh: number;
  /** ±1σ maintenance range (matches the chart band and “likely” copy). */
  tdeeSdLow: number;
  tdeeSdHigh: number;
  /** Display TDEE rounded to nearest 10 (break-even hero). */
  tdeeRounded: number;
  eatenAvg: number;
  /** Positive kg/week from the weight-trend slope. */
  lossKgPerWeek: number;
  whoopAvg: number | null;
  workoutKcal: number;
  baseKcal: number;
};

export type ObservedTdeeModel = {
  latest: ObservedTdeeLatest | null;
  points: ObservedTdeePoint[];
  /** Food budget drawn on the chart. WHOOP burn does not change this. */
  budgetKcal: number;
};

type Sample = { date: string; value: number };

type WeightSample = { date: string; kg: number };

type Regression = {
  slope: number;
  slopeSe: number;
  n: number;
};

/**
 * A Melbourne calendar day that has finished.
 * Future dates are out. Today counts only once it is marked complete or its WHOOP cycle has closed.
 * `today` is that Melbourne date (YYYY-MM-DD), already resolved by the dashboard.
 */
export function isCompletedPastDay(
  date: string,
  today: string,
  flags?: { complete?: boolean; cycle_closed?: boolean | null },
): boolean {
  if (date > today) return false;
  if (date < today) return true;
  return flags?.cycle_closed === true || flags?.complete === true;
}

function finite(value: number | null | undefined): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return value;
}

function meanBetween(samples: readonly Sample[], start: string, end: string): number | null {
  let sum = 0;
  let count = 0;
  for (const sample of samples) {
    if (sample.date < start) continue;
    if (sample.date > end) break;
    sum += sample.value;
    count += 1;
  }
  return count === 0 ? null : sum / count;
}

function meanExerciseBetween(
  days: readonly ObservedTdeeDay[],
  start: string,
  end: string,
  completed: (date: string, day?: ObservedTdeeDay) => boolean,
): number | null {
  let sum = 0;
  let count = 0;
  for (const day of days) {
    if (day.date < start) continue;
    if (day.date > end) break;
    if (!completed(day.date, day)) continue;
    count += 1;
    sum += finite(day.exercise_kcal) ?? 0;
  }
  return count === 0 ? null : sum / count;
}

function dayMonthLabel(iso: string): string {
  const [, , day] = iso.split("-");
  return String(Number(day));
}

function round10(value: number): number {
  return Math.round(value / 10) * 10;
}

/** Two-sided 95% critical value for Student's t (integer df >= 1). */
function tCritical95(df: number): number {
  if (!Number.isFinite(df) || df < 1) return 12.706;
  if (df >= 60) return 2;
  const table: number[] = [
    0, 12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179,
    2.16, 2.145, 2.131, 2.12, 2.11, 2.101, 2.093, 2.086, 2.08, 2.074, 2.069, 2.064, 2.06, 2.056,
    2.052, 2.048, 2.045, 2.042, 2.04, 2.037, 2.035, 2.032, 2.03, 2.028, 2.026, 2.024, 2.022,
    2.021, 2.02, 2.018, 2.017, 2.015, 2.014, 2.013, 2.012, 2.011, 2.01, 2.009, 2.008, 2.007,
    2.006, 2.005, 2.004, 2.003, 2.002, 2.001, 2, 2,
  ];
  return table[Math.min(Math.round(df), table.length - 1)] ?? 2;
}

function weightRegression(weights: readonly WeightSample[]): Regression | null {
  const n = weights.length;
  if (n < TDEE_MIN_WEIGHT_POINTS) return null;
  let sumX = 0;
  let sumY = 0;
  let sumXX = 0;
  let sumXY = 0;
  for (let index = 0; index < n; index += 1) {
    const x = index;
    const y = weights[index].kg;
    sumX += x;
    sumY += y;
    sumXX += x * x;
    sumXY += x * y;
  }
  const denom = n * sumXX - sumX * sumX;
  if (denom === 0) return null;
  const slope = (n * sumXY - sumX * sumY) / denom;
  const intercept = (sumY - slope * sumX) / n;
  let sse = 0;
  for (let index = 0; index < n; index += 1) {
    const residual = weights[index].kg - (intercept + slope * index);
    sse += residual * residual;
  }
  const mse = sse / (n - 2);
  const ssx = sumXX - (sumX * sumX) / n;
  if (ssx <= 0) return null;
  const slopeSe = Math.sqrt(mse / ssx);
  return { slope, slopeSe, n };
}

function tdeeFromSlope(meanEaten: number, slope: number): number {
  return meanEaten - slope * KCAL_PER_KG;
}

function weightPointsInWindow(
  weights: Map<string, number>,
  start: string,
  end: string,
): WeightSample[] {
  const points: WeightSample[] = [];
  for (let cursor = start; cursor <= end; cursor = shiftIsoDate(cursor, 1)) {
    const kg = weights.get(cursor);
    if (kg == null) continue;
    points.push({ date: cursor, kg });
  }
  return points;
}

export type WindowMetrics = {
  tdee: number | null;
  tdeeLow: number | null;
  tdeeHigh: number | null;
  /** Standard error of the maintenance TDEE estimate from the weight slope SE. */
  tdeeSe: number | null;
  tdeeSdLow: number | null;
  tdeeSdHigh: number | null;
  eatenAvg: number | null;
  lossKgPerWeek: number | null;
  whoopAvg: number | null;
  workoutKcal: number | null;
};

/** Metrics for the `windowDays` completed days ending on `endDate` (inclusive). */
export function metricsForWindow(input: {
  endDate: string;
  windowDays?: number;
  days: readonly ObservedTdeeDay[];
  weights: Map<string, number>;
  eatenSamples: readonly Sample[];
  whoopSamples: readonly Sample[];
  completed: (date: string, day?: ObservedTdeeDay) => boolean;
}): WindowMetrics {
  const windowDays = input.windowDays ?? TDEE_WINDOW_DAYS;
  const start = shiftIsoDate(input.endDate, -(windowDays - 1));
  const eatenAvg = meanBetween(input.eatenSamples, start, input.endDate);
  const whoopAvg = meanBetween(input.whoopSamples, start, input.endDate);
  const workoutKcal = meanExerciseBetween(input.days, start, input.endDate, input.completed);
  const weightPoints = weightPointsInWindow(input.weights, start, input.endDate);
  const regression = weightRegression(weightPoints);
  if (eatenAvg == null || regression == null) {
    return {
      tdee: null,
      tdeeLow: null,
      tdeeHigh: null,
      tdeeSe: null,
      tdeeSdLow: null,
      tdeeSdHigh: null,
      eatenAvg,
      lossKgPerWeek: null,
      whoopAvg,
      workoutKcal,
    };
  }
  const { slope, slopeSe, n } = regression;
  const tdee = tdeeFromSlope(eatenAvg, slope);
  const df = n - 2;
  const t = tCritical95(df);
  const slopeLow = slope - t * slopeSe;
  const slopeHigh = slope + t * slopeSe;
  const tdeeLow = tdeeFromSlope(eatenAvg, slopeHigh);
  const tdeeHigh = tdeeFromSlope(eatenAvg, slopeLow);
  const tdeeSe = slopeSe * KCAL_PER_KG;
  const tdeeSdLow = tdee - tdeeSe;
  const tdeeSdHigh = tdee + tdeeSe;
  const lossKgPerWeek = Math.max(0, -slope * 7);
  return {
    tdee,
    tdeeLow,
    tdeeHigh,
    tdeeSe,
    tdeeSdLow,
    tdeeSdHigh,
    eatenAvg,
    lossKgPerWeek,
    whoopAvg,
    workoutKcal,
  };
}

function hasPlot(point: ObservedTdeePoint): boolean {
  return (
    point.maintenance != null ||
    point.eatenAvg != null ||
    point.whoopAvg != null ||
    point.whoopDaily != null
  );
}

/**
 * Observed maintenance TDEE uses 21-day mean eaten minus the OLS weight slope × 7,700 kcal/kg.
 * WHOOP averages use closed cycles only. The food budget is passed through unchanged.
 */
export function buildObservedTdeeModel(input: {
  days: readonly ObservedTdeeDay[];
  weights?: readonly ObservedTdeeWeight[];
  today: string;
  budgetKcal: number;
}): ObservedTdeeModel {
  const budgetKcal = Number.isFinite(input.budgetKcal) ? input.budgetKcal : 0;
  const todayRow = input.days.find((day) => day.date === input.today);
  const todayDone = todayRow?.cycle_closed === true || todayRow?.complete === true;
  const sortedDays = [...input.days].sort((a, b) => a.date.localeCompare(b.date));
  const dayByDate = new Map(sortedDays.map((day) => [day.date, day]));
  const completed = (date: string, day?: ObservedTdeeDay) => {
    if (date > input.today) return false;
    if (date < input.today) return true;
    const row = day ?? dayByDate.get(date);
    return row?.cycle_closed === true || row?.complete === true || todayDone;
  };

  function hasFullWindow(endDate: string): boolean {
    for (let back = 0; back < TDEE_WINDOW_DAYS; back += 1) {
      if (!completed(shiftIsoDate(endDate, -back))) return false;
    }
    return true;
  }

  const weights = new Map<string, number>();
  for (const point of input.weights ?? []) {
    const kg = finite(point.kg);
    if (kg == null || !completed(point.date)) continue;
    weights.set(point.date, kg);
  }
  for (const day of input.days) {
    const kg = finite(day.weight_kg);
    if (kg == null || !completed(day.date)) continue;
    weights.set(day.date, kg);
  }

  const eatenSamples: Sample[] = [];
  const whoopSamples: Sample[] = [];
  const whoopOn = new Map<string, number>();
  const eligibleDates: string[] = [];
  const seen = new Set<string>();

  for (const day of sortedDays) {
    if (!completed(day.date) || seen.has(day.date)) continue;
    seen.add(day.date);
    eligibleDates.push(day.date);
    const eaten = finite(day.kcal);
    if (eaten != null) eatenSamples.push({ date: day.date, value: eaten });
    const burn = finite(day.whoop_burn_kcal);
    if (burn != null && day.cycle_closed === true) {
      whoopSamples.push({ date: day.date, value: burn });
      whoopOn.set(day.date, burn);
    }
  }

  const chartDates = eligibleDates.slice(-TDEE_WINDOW_DAYS);

  const points: ObservedTdeePoint[] = chartDates.map((date) => {
    const fullWindow = hasFullWindow(date);
    const metrics = fullWindow
      ? metricsForWindow({
          endDate: date,
          days: input.days,
          weights,
          eatenSamples,
          whoopSamples,
          completed,
        })
      : null;
    return {
      date,
      label: dayMonthLabel(date),
      maintenance: metrics?.tdee ?? null,
      maintenanceSe: metrics?.tdeeSe ?? null,
      eatenAvg: metrics?.eatenAvg ?? null,
      whoopAvg: metrics?.whoopAvg ?? null,
      whoopDaily: whoopOn.get(date) ?? null,
    };
  });

  const first = points.findIndex(hasPlot);
  let last = -1;
  for (let index = points.length - 1; index >= 0; index -= 1) {
    if (hasPlot(points[index])) {
      last = index;
      break;
    }
  }
  const visible = first < 0 || last < first ? [] : points.slice(first, last + 1);

  let latest: ObservedTdeeLatest | null = null;
  const summaryDate = eligibleDates.at(-1);
  if (summaryDate && hasFullWindow(summaryDate)) {
    const metrics = metricsForWindow({
      endDate: summaryDate,
      days: input.days,
      weights,
      eatenSamples,
      whoopSamples,
      completed,
    });
    if (
      metrics.tdee != null &&
      metrics.tdeeLow != null &&
      metrics.tdeeHigh != null &&
      metrics.tdeeSdLow != null &&
      metrics.tdeeSdHigh != null &&
      metrics.eatenAvg != null &&
      metrics.lossKgPerWeek != null &&
      metrics.workoutKcal != null
    ) {
      const tdeeRounded = round10(metrics.tdee);
      const workoutRounded = round10(metrics.workoutKcal);
      const baseKcal = tdeeRounded - workoutRounded;
      latest = {
        date: summaryDate,
        tdee: metrics.tdee,
        tdeeLow: metrics.tdeeLow,
        tdeeHigh: metrics.tdeeHigh,
        tdeeSdLow: metrics.tdeeSdLow,
        tdeeSdHigh: metrics.tdeeSdHigh,
        tdeeRounded,
        eatenAvg: metrics.eatenAvg,
        lossKgPerWeek: metrics.lossKgPerWeek,
        whoopAvg: metrics.whoopAvg,
        workoutKcal: workoutRounded,
        baseKcal,
      };
    }
  }

  return { latest, points: visible, budgetKcal };
}

export type DayMaintenance = {
  tdee: number | null;
  tdeeSe: number | null;
  eatenAvg: number | null;
  whoopAvg: number | null;
};

/**
 * Maintenance, eaten average, and WHOOP average for every completed day.
 * Partial windows still return the averages they can; regression TDEE stays
 * null until the weight sample is large enough. Does not change the food budget.
 */
export function maintenanceForCompletedDays(input: {
  days: readonly ObservedTdeeDay[];
  weights?: readonly ObservedTdeeWeight[];
  today: string;
}): Map<string, DayMaintenance> {
  const result = new Map<string, DayMaintenance>();
  const sortedDays = [...input.days].sort((a, b) => a.date.localeCompare(b.date));
  const dayByDate = new Map(sortedDays.map((day) => [day.date, day]));
  const completed = (date: string, day?: ObservedTdeeDay) => {
    if (date > input.today) return false;
    if (date < input.today) return true;
    const row = day ?? dayByDate.get(date);
    return row?.cycle_closed === true || row?.complete === true;
  };

  const weights = new Map<string, number>();
  for (const point of input.weights ?? []) {
    const kg = finite(point.kg);
    if (kg == null || !completed(point.date)) continue;
    weights.set(point.date, kg);
  }
  for (const day of sortedDays) {
    const kg = finite(day.weight_kg);
    if (kg == null || !completed(day.date)) continue;
    weights.set(day.date, kg);
  }

  const eatenSamples: Sample[] = [];
  const whoopSamples: Sample[] = [];
  const dates: string[] = [];
  const seen = new Set<string>();
  for (const day of sortedDays) {
    if (!completed(day.date) || seen.has(day.date)) continue;
    seen.add(day.date);
    dates.push(day.date);
    const eaten = finite(day.kcal);
    if (eaten != null) eatenSamples.push({ date: day.date, value: eaten });
    const burn = finite(day.whoop_burn_kcal);
    if (burn != null && day.cycle_closed === true) {
      whoopSamples.push({ date: day.date, value: burn });
    }
  }

  for (const date of dates) {
    const metrics = metricsForWindow({
      endDate: date,
      days: sortedDays,
      weights,
      eatenSamples,
      whoopSamples,
      completed,
    });
    result.set(date, {
      tdee: metrics.tdee,
      tdeeSe: metrics.tdeeSe,
      eatenAvg: metrics.eatenAvg,
      whoopAvg: metrics.whoopAvg,
    });
  }
  return result;
}

/** "2,576–2,969" for a maintenance range using display rounding to tens. */
export function formatTdeeRange(low: number, high: number): string {
  return `${formatNumber(round10(low))}–${formatNumber(round10(high))}`;
}

/** WHOOP label for the breakdown bar tick. */
export function formatWhoopBarLabel(whoopAvg: number): string {
  return `WHOOP says ${formatNumber(round10(whoopAvg))}`;
}