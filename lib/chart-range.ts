import { fixedTdeeCumulativeForChartDays } from "@/lib/deficit";
import { formatNumber, parseIsoDate, shiftIsoDate } from "@/lib/format";
import { ANCHOR_TDEE_KCAL, blendedMaintenance, logDayNumber } from "@/lib/maintenance-blend";
import { maintenanceForCompletedDays } from "@/lib/observed-tdee";

export const CHART_RANGES = [
  { id: "14d", label: "14d", name: "14 days" },
  { id: "1m", label: "1m", name: "1 month" },
  { id: "6m", label: "6m", name: "6 months" },
  { id: "all", label: "All", name: "All time" },
] as const;

export type ChartRangeId = (typeof CHART_RANGES)[number]["id"];

/** All off (28-day scroll). Persisted as `14d`; legacy `1m` maps here too. */
export const DEFAULT_CHART_RANGE: ChartRangeId = "14d";

/** Visible day count when All is off. */
export const CHART_VISIBLE_DAYS = 28;

/** Plot breathing room: one category slot padded on each side of the visible window. */
export const CHART_X_EDGE_DAYS = 1;

/** Inclusive index range expanded by edge padding and clamped to the series. */
export function chartWindowIndices(
  windowStart: number,
  windowEnd: number,
  labelCount: number,
  edgeDays: number = CHART_X_EDGE_DAYS,
): { start: number; end: number } {
  if (labelCount <= 0) return { start: 0, end: -1 };
  return {
    start: Math.max(0, windowStart - edgeDays),
    end: Math.min(labelCount - 1, windowEnd + edgeDays),
  };
}

/** Inclusive indices for the latest {@link CHART_VISIBLE_DAYS} slots (scroll pinned to the end). */
export function chartLatestWindowIndices(labelCount: number): { start: number; end: number } {
  if (labelCount <= 0) return { start: 0, end: -1 };
  const windowStart = Math.max(0, labelCount - CHART_VISIBLE_DAYS);
  return { start: windowStart, end: labelCount - 1 };
}

/** Edge-padded range for y rescaling on the latest visible slice (non-scroll and scroll). */
export function chartPaddedLatestWindow(labelCount: number): { start: number; end: number } {
  const latest = chartLatestWindowIndices(labelCount);
  return chartWindowIndices(latest.start, latest.end, labelCount);
}

/** Horizontal layout padding (px) for one edge day on each side of the plot. */
export function chartXEdgePaddingPx(plotWidthPx: number, labelCount: number): number {
  if (labelCount < 1 || !Number.isFinite(plotWidthPx) || plotWidthPx < 1) return 0;
  return plotWidthPx / labelCount;
}

export function isChartRange(value: string | null | undefined): value is ChartRangeId {
  return value === "14d" || value === "1m" || value === "6m" || value === "all";
}

/** Maps legacy range values to the stored on/off preference. */
export function normalizeChartRange(value: string | null | undefined): ChartRangeId {
  if (value === "6m" || value === "all") return "all";
  if (value === "14d" || value === "1m") return "14d";
  return DEFAULT_CHART_RANGE;
}

export function parseChartRange(value: string | string[] | undefined): ChartRangeId {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw) return DEFAULT_CHART_RANGE;
  return normalizeChartRange(raw);
}

/** Full-history condensed view (trend lines only, no scroll). */
export function chartAllEnabled(range: ChartRangeId): boolean {
  return range === "6m" || range === "all";
}

/** @deprecated Weekly buckets removed; kept for callers that read the flag. */
export function isWeeklyChartRange(_range: ChartRangeId): boolean {
  return false;
}

/** Server data window: charts scroll client-side over the full log. */
export function chartRangeStart(_range: ChartRangeId, _endDate: string): string | null {
  return null;
}

export function addCalendarMonths(iso: string, months: number): string {
  const [year, month, day] = iso.split("-").map(Number);
  const cursor = new Date(Date.UTC(year, month - 1 + months, 1));
  const last = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 0)).getUTCDate();
  cursor.setUTCDate(Math.min(day, last));
  return cursor.toISOString().slice(0, 10);
}

/** Monday of the ISO week containing `iso`. */
export function weekStartMonday(iso: string): string {
  const day = parseIsoDate(iso).getUTCDay();
  const delta = day === 0 ? -6 : 1 - day;
  return shiftIsoDate(iso, delta);
}

const WEEK_LABEL = new Intl.DateTimeFormat("en-AU", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});

export function formatWeekStartLabel(monday: string): string {
  return WEEK_LABEL.format(parseIsoDate(monday));
}

export type RangeDay = {
  date: string;
  label: string;
  weight_kg: number | null;
  kcal: number | null;
  protein_g: number;
  fibre_g?: number;
  water_l: number;
  whoop_burn_kcal: number | null;
  deficit_kcal: number | null;
  cumulative_deficit_kcal: number | null;
  /** WHOOP cycle closed for this date, when the dashboard knows. */
  cycle_closed?: boolean | null;
  /** Day marked complete. A closed cycle or a complete flag counts as finished. */
  complete?: boolean;
};

export type DietChartTargets = {
  calories_kcal: number;
  protein_g: number;
  water_l: number;
};

export type DietChartModel = {
  weekly: boolean;
  /** Full history fitted in tile; hides daily bars/dots. */
  condensed: boolean;
  labels: string[];
  goalWeightKg: number;
  weightKg: Array<number | null>;
  weightAvg7: Array<number | null>;
  deficitWhoop: Array<number | null>;
  deficitFixed: Array<number | null>;
  /** Blended maintenance minus food, on the same days as the fixed line. */
  deficitDaily: Array<number | null>;
  kcal: Array<number | null>;
  whoopKcal: Array<number | null>;
  proteinG: Array<number | null>;
  fibreG: Array<number | null>;
  waterL: Array<number | null>;
  targets: DietChartTargets;
  averages: {
    kcalPerDay: number | null;
    proteinPerDay: number | null;
    fibrePerDay: number | null;
    waterPerDay: number | null;
    /** Y value of the average line. Weekly charts draw the daily average × 7. */
    kcalLine: number | null;
    proteinLine: number | null;
    waterLine: number | null;
  };
  /** Parallel to the plotted points. True when that bar includes an open today. */
  inProgress: boolean[];
  /** Calendar today is in the window and its WHOOP cycle is still open. */
  openToday: boolean;
  /** Index of the selected day on the plotted axis, when that day is in the window. */
  highlightIndex: number | null;
};

function finiteOrNull(value: number | null | undefined): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return value;
}

/** Food was logged. A zero-calorie entry still counts; a missing day does not. */
export function loggedKcal(day: Pick<RangeDay, "kcal">): number | null {
  return finiteOrNull(day.kcal);
}

/** Protein counts on days with logged food, including an explicit 0 g. */
export function loggedProtein(day: Pick<RangeDay, "kcal" | "protein_g">): number | null {
  if (loggedKcal(day) == null) return null;
  return finiteOrNull(day.protein_g);
}

/** Fibre sums on logged days; missing per-food values count as 0 g. */
export function loggedFibre(day: Pick<RangeDay, "kcal" | "fibre_g">): number | null {
  if (loggedKcal(day) == null) return null;
  const value = day.fibre_g;
  if (value == null || !Number.isFinite(value)) return 0;
  return value;
}

/** Water counts only when some amount was logged. */
export function loggedWater(day: Pick<RangeDay, "water_l">): number | null {
  const value = finiteOrNull(day.water_l);
  if (value == null || value <= 0) return null;
  return value;
}

export function sumOfLogged(values: Array<number | null>): number | null {
  let sum = 0;
  let count = 0;
  for (const value of values) {
    if (value == null || !Number.isFinite(value)) continue;
    sum += value;
    count += 1;
  }
  return count === 0 ? null : sum;
}

export function meanOfLogged(values: Array<number | null>): number | null {
  const sum = sumOfLogged(values);
  if (sum == null) return null;
  let count = 0;
  for (const value of values) {
    if (value != null && Number.isFinite(value)) count += 1;
  }
  return count === 0 ? null : sum / count;
}

function lastLogged(values: Array<number | null>): number | null {
  for (let index = values.length - 1; index >= 0; index -= 1) {
    const value = values[index];
    if (value != null && Number.isFinite(value)) return value;
  }
  return null;
}

/**
 * Horizontal line for a per-day average.
 * Weekly bars are sums, so the same daily average is drawn at ×7.
 */
export function averageLineValue(perDay: number | null, weekly: boolean): number | null {
  if (perDay == null || !Number.isFinite(perDay)) return null;
  return weekly ? perDay * 7 : perDay;
}

export function formatKcalPerDay(value: number | null): string | null {
  if (value == null || !Number.isFinite(value)) return null;
  return `Avg ${formatNumber(Math.round(value))} kcal/day`;
}

export function formatProteinPerDay(value: number | null): string | null {
  if (value == null || !Number.isFinite(value)) return null;
  return `Avg ${formatNumber(Math.round(value))} g/day`;
}

export function formatFibrePerDay(value: number | null): string | null {
  if (value == null || !Number.isFinite(value)) return null;
  return `Avg ${formatNumber(Math.round(value))} g/day`;
}

export function formatWaterPerDay(value: number | null): string | null {
  if (value == null || !Number.isFinite(value)) return null;
  return `Avg ${formatNumber(value, 1)} L/day`;
}

type ChartPoint = {
  date: string;
  label: string;
  weightKg: number | null;
  weightAvg7: number | null;
  kcal: number | null;
  proteinG: number | null;
  fibreG: number | null;
  waterL: number | null;
  whoopKcal: number | null;
  deficitCumulative: number | null;
  fixedCumulative: number | null;
  dailyCumulative: number | null;
  inProgress: boolean;
  /** False for an open today, so partial intake stays out of the period average. */
  includeInAverage: boolean;
};

function weekLabel(monday: string): string {
  return formatWeekStartLabel(monday);
}

function bucketWeek(days: ChartPoint[]): ChartPoint {
  const start = weekStartMonday(days[0]?.date ?? "");
  return {
    date: start,
    label: weekLabel(start),
    weightKg: meanOfLogged(days.map((day) => day.weightKg)),
    weightAvg7: lastLogged(days.map((day) => day.weightAvg7)),
    kcal: sumOfLogged(days.map((day) => day.kcal)),
    proteinG: sumOfLogged(days.map((day) => day.proteinG)),
    fibreG: sumOfLogged(days.map((day) => day.fibreG)),
    waterL: sumOfLogged(days.map((day) => day.waterL)),
    whoopKcal: sumOfLogged(days.map((day) => day.whoopKcal)),
    deficitCumulative: lastLogged(days.map((day) => day.deficitCumulative)),
    fixedCumulative: lastLogged(days.map((day) => day.fixedCumulative)),
    dailyCumulative: lastLogged(days.map((day) => day.dailyCumulative)),
    inProgress: days.some((day) => day.inProgress),
    includeInAverage: false,
  };
}

function groupWeeks(days: ChartPoint[]): ChartPoint[] {
  const groups = new Map<string, ChartPoint[]>();
  for (const day of days) {
    const start = weekStartMonday(day.date);
    const group = groups.get(start);
    if (group) group.push(day);
    else groups.set(start, [day]);
  }
  return [...groups.keys()].sort().map((start) => bucketWeek(groups.get(start) ?? []));
}

function emptyModel(
  weekly: boolean,
  condensed: boolean,
  goalWeightKg: number,
  targets: DietChartTargets,
): DietChartModel {
  const factor = weekly ? 7 : 1;
  return {
    weekly,
    condensed,
    labels: [],
    goalWeightKg,
    weightKg: [],
    weightAvg7: [],
    deficitWhoop: [],
    deficitFixed: [],
    deficitDaily: [],
    kcal: [],
    whoopKcal: [],
    proteinG: [],
    fibreG: [],
    waterL: [],
    targets: {
      calories_kcal: targets.calories_kcal * factor,
      protein_g: targets.protein_g * factor,
      water_l: targets.water_l * factor,
    },
    averages: {
      kcalPerDay: null,
      proteinPerDay: null,
      fibrePerDay: null,
      waterPerDay: null,
      kcalLine: null,
      proteinLine: null,
      waterLine: null,
    },
    inProgress: [],
    openToday: false,
    highlightIndex: null,
  };
}

function toSeries(
  points: ChartPoint[],
  weekly: boolean,
  goalWeightKg: number,
  targets: DietChartTargets,
  days: ChartPoint[],
  highlightIndex: number | null,
  condensed: boolean,
): DietChartModel {
  const factor = weekly ? 7 : 1;
  const counted = days.filter((day) => day.includeInAverage);
  const kcalPerDay = meanOfLogged(counted.map((day) => day.kcal));
  const proteinPerDay = meanOfLogged(counted.map((day) => day.proteinG));
  const fibrePerDay = meanOfLogged(counted.map((day) => day.fibreG));
  const waterPerDay = meanOfLogged(counted.map((day) => day.waterL));
  return {
    weekly,
    condensed,
    labels: points.map((point) => point.label),
    goalWeightKg,
    weightKg: points.map((point) => point.weightKg),
    weightAvg7: points.map((point) => point.weightAvg7),
    deficitWhoop: points.map((point) => point.deficitCumulative),
    deficitFixed: points.map((point) => point.fixedCumulative),
    deficitDaily: points.map((point) => point.dailyCumulative),
    kcal: points.map((point) => point.kcal),
    whoopKcal: points.map((point) => point.whoopKcal),
    proteinG: points.map((point) => point.proteinG),
    fibreG: points.map((point) => point.fibreG),
    waterL: points.map((point) => point.waterL),
    targets: {
      calories_kcal: targets.calories_kcal * factor,
      protein_g: targets.protein_g * factor,
      water_l: targets.water_l * factor,
    },
    averages: {
      kcalPerDay,
      proteinPerDay,
      fibrePerDay,
      waterPerDay,
      kcalLine: averageLineValue(kcalPerDay, weekly),
      proteinLine: averageLineValue(proteinPerDay, weekly),
      waterLine: averageLineValue(waterPerDay, weekly),
    },
    inProgress: points.map((point) => point.inProgress),
    openToday: days.some((day) => day.inProgress),
    highlightIndex,
  };
}

/** Today stays off the WHOOP line and the averages while its cycle is still open. */
export function isOpenToday(
  day: Pick<RangeDay, "date" | "cycle_closed" | "complete">,
  today: string | null | undefined,
): boolean {
  if (!today || day.date !== today) return false;
  return day.cycle_closed !== true && day.complete !== true;
}

/**
 * Window and, for 6 months and all time, weekly buckets for the diet charts.
 *
 * Averages use every logged day in the window, not the weekly bar heights.
 * Cumulative deficit lines keep their running total from before the window.
 * `weightRolling7` is parallel to `days` and already includes the 7-day window.
 */
export function buildDietChartModel(input: {
  days: RangeDay[];
  weightRolling7: Array<number | null>;
  range: ChartRangeId;
  targets: DietChartTargets;
  goalWeightKg: number;
  /** Melbourne calendar day. An open cycle on this date is left out of burn and averages. */
  today?: string | null;
  /** Selected day. A faint band is drawn when it falls inside the plotted window. */
  highlightDate?: string | null;
  /** Extra weigh-ins. Day rows already carry weight_kg. */
  weights?: ReadonlyArray<{ date: string; kg: number }>;
}): DietChartModel {
  const end = input.days.reduce<string | null>((latest, day) => {
    if (latest == null || day.date > latest) return day.date;
    return latest;
  }, null);
  const condensed = chartAllEnabled(input.range);
  if (end == null) return emptyModel(false, condensed, input.goalWeightKg, input.targets);

  const fixed = fixedTdeeCumulativeForChartDays(
    input.days.map((day) => ({
      plotted: day.deficit_kcal != null,
      foodKcal: day.kcal,
      whoopKcal: day.whoop_burn_kcal,
    })),
    ANCHOR_TDEE_KCAL,
  );
  const startDate = input.days.reduce(
    (min, day) => (day.date < min ? day.date : min),
    input.days[0]?.date ?? end,
  );
  const maintenance = maintenanceForCompletedDays({
    days: input.days.map((day) => ({
      date: day.date,
      kcal: day.kcal,
      weight_kg: day.weight_kg,
      whoop_burn_kcal: day.whoop_burn_kcal,
      cycle_closed: day.cycle_closed,
      complete: day.complete,
    })),
    weights: input.weights,
    today: input.today ?? shiftIsoDate(end, 1),
  });
  let dailyRunning = 0;
  const dailyValues = input.days.map((day) => {
    if (day.deficit_kcal == null) return null;
    const food = finiteOrNull(day.kcal);
    const burn = finiteOrNull(day.whoop_burn_kcal);
    if (food != null && burn != null) {
      const calculated = maintenance.get(day.date)?.tdee ?? null;
      dailyRunning += blendedMaintenance(logDayNumber(startDate, day.date), calculated) - food;
    }
    return dailyRunning;
  });
  const visible: ChartPoint[] = [];
  input.days.forEach((day, index) => {
    if (day.date > end) return;
    visible.push({
      date: day.date,
      label: day.label,
      weightKg: finiteOrNull(day.weight_kg),
      weightAvg7: finiteOrNull(input.weightRolling7[index]),
      kcal: loggedKcal(day),
      proteinG: loggedProtein(day),
      fibreG: loggedFibre(day),
      waterL: loggedWater(day),
      whoopKcal: isOpenToday(day, input.today) ? null : finiteOrNull(day.whoop_burn_kcal),
      deficitCumulative: day.deficit_kcal == null ? null : finiteOrNull(day.cumulative_deficit_kcal),
      fixedCumulative: finiteOrNull(fixed.values[index]),
      dailyCumulative: finiteOrNull(dailyValues[index]),
      inProgress: isOpenToday(day, input.today),
      includeInAverage: !isOpenToday(day, input.today),
    });
  });
  visible.sort((a, b) => a.date.localeCompare(b.date));
  const points = visible;
  const averageDays = condensed
    ? visible
    : visible.length <= CHART_VISIBLE_DAYS
      ? visible
      : visible.slice(-CHART_VISIBLE_DAYS);
  const highlight = input.highlightDate;
  const highlightIndex =
    highlight == null ? null : points.findIndex((point) => point.date === highlight);
  return toSeries(
    points,
    false,
    input.goalWeightKg,
    input.targets,
    averageDays,
    highlightIndex != null && highlightIndex >= 0 ? highlightIndex : null,
    condensed,
  );
}
