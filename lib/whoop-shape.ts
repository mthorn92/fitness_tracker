import { shiftIsoDate } from "@/lib/format";

/** One dietary kilocalorie, in kilojoules. WHOOP cycle and workout scores are kilojoules. */
export const KJ_PER_KCAL = 4.184;
const MELBOURNE = "Australia/Melbourne";

export type WhoopCycleRow = {
  id: string;
  waking_date: string;
  start_at: string | null;
  end_at: string | null;
  timezone_offset: string | null;
  strain: number | null;
  kilojoule: number | null;
  kcal: number | null;
  average_heart_rate: number | null;
  max_heart_rate: number | null;
  step_count: number | null;
  score_state: string | null;
  updated_at: string | null;
  sleep_id: string | null;
};

export type WhoopRecoveryRow = {
  cycle_id: string;
  sleep_id: string | null;
  waking_date: string;
  recovery_score: number | null;
  resting_heart_rate: number | null;
  hrv_rmssd_milli: number | null;
  spo2_percentage: number | null;
  skin_temp_celsius: number | null;
  score_state: string | null;
  updated_at: string | null;
};

export type WhoopSleepRow = {
  id: string;
  cycle_id: string | null;
  waking_date: string;
  start_at: string | null;
  end_at: string | null;
  timezone_offset: string | null;
  nap: boolean;
  asleep_hours: number | null;
  in_bed_hours: number | null;
  sleep_performance_percentage: number | null;
  sleep_consistency_percentage: number | null;
  sleep_efficiency_percentage: number | null;
  respiratory_rate: number | null;
  score_state: string | null;
  updated_at: string | null;
};

export type WhoopWorkoutRow = {
  id: string;
  date: string;
  start_at: string | null;
  end_at: string | null;
  timezone_offset: string | null;
  sport_name: string;
  sport_id: number | null;
  duration_min: number | null;
  strain: number | null;
  kilojoule: number | null;
  kcal: number | null;
  average_heart_rate: number | null;
  max_heart_rate: number | null;
  score_state: string | null;
  updated_at: string | null;
};

export type WhoopDayWorkout = {
  id: string;
  sport: string;
  start: string | null;
  end: string | null;
  minutes: number | null;
  strain: number | null;
  kcal: number | null;
  avg_hr: number | null;
  max_hr: number | null;
};

export type WhoopDay = {
  date: string;
  cycle_id: string | null;
  start: string | null;
  end: string | null;
  cycle_closed: boolean;
  kcal: number | null;
  strain: number | null;
  avg_hr: number | null;
  max_hr: number | null;
  recovery_pct: number | null;
  resting_hr: number | null;
  hrv_ms: number | null;
  spo2_pct: number | null;
  skin_temp_c: number | null;
  sleep: {
    asleep_hours: number | null;
    in_bed_hours: number | null;
    performance_pct: number | null;
    efficiency_pct: number | null;
    consistency_pct: number | null;
    respiratory_rate: number | null;
  } | null;
  workouts: WhoopDayWorkout[];
};

export function kcalFromKilojoule(kilojoule: number | null): number | null {
  if (kilojoule == null || !Number.isFinite(kilojoule)) return null;
  return Math.round(kilojoule / KJ_PER_KCAL);
}

/**
 * Australia/Melbourne date of an instant, plus the local hour (0–23).
 * WHOOP's sleep-to-sleep day is not the UTC date.
 */
export function melbourneParts(iso: string): { date: string; hour: number } | null {
  const instant = new Date(iso);
  if (Number.isNaN(instant.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: MELBOURNE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(instant);
  const pick = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? "";
  let hour = Number(pick("hour"));
  if (hour === 24) hour = 0;
  const date = `${pick("year")}-${pick("month")}-${pick("day")}`;
  if (!Number.isFinite(hour) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  return { date, hour };
}

export function melbourneCalendarDate(iso: string): string | null {
  return melbourneParts(iso)?.date ?? null;
}

/**
 * Waking date for a cycle (or a night of sleep).
 * WHOOP starts the cycle at sleep onset. An onset from noon onward belongs to the
 * next Melbourne morning; an onset before noon belongs to that calendar date.
 * That matches the seeded cycles: evening starts (+11) map to the following date.
 */
export function wakingDateFromStart(startIso: string): string | null {
  const parts = melbourneParts(startIso);
  if (!parts) return null;
  return parts.hour >= 12 ? shiftIsoDate(parts.date, 1) : parts.date;
}

export function cycleClosed(end: string | null, scoreState: string | null): boolean {
  return end != null && end !== "" && scoreState === "SCORED";
}

export function parseCycleRecord(value: unknown): WhoopCycleRow | null {
  const row = asRecord(value);
  if (!row) return null;
  const id = asId(row.id);
  const start = asString(row.start);
  if (!id || !start) return null;
  const waking = wakingDateFromStart(start);
  if (!waking) return null;
  const score = asRecord(row.score);
  const kilojoule = score ? asNumber(score.kilojoule) : null;
  return {
    id,
    waking_date: waking,
    start_at: start,
    end_at: asString(row.end),
    timezone_offset: asString(row.timezone_offset),
    strain: score ? asNumber(score.strain) : null,
    kilojoule,
    kcal: kcalFromKilojoule(kilojoule),
    average_heart_rate: score ? asNumber(score.average_heart_rate) : null,
    max_heart_rate: score ? asNumber(score.max_heart_rate) : null,
    step_count: score ? asNumber(score.step_count) ?? asNumber(row.step_count) : asNumber(row.step_count),
    score_state: asString(row.score_state),
    updated_at: asString(row.updated_at),
    sleep_id: asId(row.sleep_id),
  };
}

export function parseRecoveryRecord(value: unknown, wakingDate: string | null): WhoopRecoveryRow | null {
  const row = asRecord(value);
  if (!row || !wakingDate) return null;
  const cycleId = asId(row.cycle_id);
  if (!cycleId) return null;
  const score = asRecord(row.score);
  return {
    cycle_id: cycleId,
    sleep_id: asId(row.sleep_id),
    waking_date: wakingDate,
    recovery_score: score ? asNumber(score.recovery_score) : null,
    resting_heart_rate: score ? asNumber(score.resting_heart_rate) : null,
    hrv_rmssd_milli: score ? asNumber(score.hrv_rmssd_milli) : null,
    spo2_percentage: score ? asNumber(score.spo2_percentage) : null,
    skin_temp_celsius: score ? asNumber(score.skin_temp_celsius) : null,
    score_state: asString(row.score_state),
    updated_at: asString(row.updated_at),
  };
}

export function parseSleepRecord(value: unknown, cycleWakingDate: string | null): WhoopSleepRow | null {
  const row = asRecord(value);
  if (!row) return null;
  const id = asId(row.id);
  const start = asString(row.start);
  if (!id || !start) return null;
  const nap = row.nap === true;
  const waking = cycleWakingDate ?? (nap ? melbourneCalendarDate(start) : wakingDateFromStart(start));
  if (!waking) return null;
  const score = asRecord(row.score);
  const stage = score ? asRecord(score.stage_summary) : null;
  return {
    id,
    cycle_id: asId(row.cycle_id),
    waking_date: waking,
    start_at: start,
    end_at: asString(row.end),
    timezone_offset: asString(row.timezone_offset),
    nap,
    asleep_hours: asleepHours(stage),
    in_bed_hours: stage ? hoursFromMilli(asNumber(stage.total_in_bed_time_milli)) : null,
    sleep_performance_percentage: score ? asNumber(score.sleep_performance_percentage) : null,
    sleep_consistency_percentage: score ? asNumber(score.sleep_consistency_percentage) : null,
    sleep_efficiency_percentage: score ? asNumber(score.sleep_efficiency_percentage) : null,
    respiratory_rate: score ? asNumber(score.respiratory_rate) : null,
    score_state: asString(row.score_state),
    updated_at: asString(row.updated_at),
  };
}

export function parseWorkoutRecord(value: unknown): WhoopWorkoutRow | null {
  const row = asRecord(value);
  if (!row) return null;
  const id = asId(row.id);
  const start = asString(row.start);
  const sport = asString(row.sport_name);
  if (!id || !start || !sport) return null;
  const date = melbourneCalendarDate(start);
  if (!date) return null;
  const end = asString(row.end);
  const score = asRecord(row.score);
  const kilojoule = score ? asNumber(score.kilojoule) : null;
  return {
    id,
    date,
    start_at: start,
    end_at: end,
    timezone_offset: asString(row.timezone_offset),
    sport_name: sport,
    sport_id: asNumber(row.sport_id),
    duration_min: minutesBetween(start, end),
    strain: score ? asNumber(score.strain) : null,
    kilojoule,
    kcal: kcalFromKilojoule(kilojoule),
    average_heart_rate: score ? asNumber(score.average_heart_rate) : null,
    max_heart_rate: score ? asNumber(score.max_heart_rate) : null,
    score_state: asString(row.score_state),
    updated_at: asString(row.updated_at),
  };
}

export function shapeWhoopDays(input: {
  cycles: WhoopCycleRow[];
  recovery: WhoopRecoveryRow[];
  sleep: WhoopSleepRow[];
  workouts: WhoopWorkoutRow[];
}): WhoopDay[] {
  const dates = new Set<string>();
  for (const row of input.cycles) dates.add(row.waking_date);
  for (const row of input.recovery) dates.add(row.waking_date);
  for (const row of input.sleep) dates.add(row.waking_date);
  for (const row of input.workouts) dates.add(row.date);
  return [...dates].sort().map((date) => {
    const cycles = input.cycles.filter((row) => row.waking_date === date);
    const cycle = pickCycle(cycles);
    const recovery = pickRecovery(
      input.recovery.filter((row) => row.waking_date === date),
      cycle,
    );
    const sleep = pickSleep(
      input.sleep.filter((row) => row.waking_date === date),
      cycle,
    );
    const workouts = input.workouts
      .filter((row) => row.date === date)
      .slice()
      .sort((a, b) => (a.start_at ?? "").localeCompare(b.start_at ?? ""))
      .map(shapeWorkout);
    return {
      date,
      cycle_id: cycle?.id ?? null,
      start: cycle?.start_at ?? null,
      end: cycle?.end_at ?? null,
      cycle_closed: cycle ? cycleClosed(cycle.end_at, cycle.score_state) : false,
      kcal: cycle?.kcal ?? null,
      strain: cycle?.strain ?? null,
      avg_hr: cycle?.average_heart_rate ?? null,
      max_hr: cycle?.max_heart_rate ?? null,
      recovery_pct: recovery?.recovery_score ?? null,
      resting_hr: recovery?.resting_heart_rate ?? null,
      hrv_ms: recovery?.hrv_rmssd_milli ?? null,
      spo2_pct: recovery?.spo2_percentage ?? null,
      skin_temp_c: recovery?.skin_temp_celsius ?? null,
      sleep: sleep
        ? {
            asleep_hours: sleep.asleep_hours,
            in_bed_hours: sleep.in_bed_hours,
            performance_pct: sleep.sleep_performance_percentage,
            efficiency_pct: sleep.sleep_efficiency_percentage,
            consistency_pct: sleep.sleep_consistency_percentage,
            respiratory_rate: sleep.respiratory_rate,
          }
        : null,
      workouts,
    };
  });
}

export function hoursFromMilli(value: number | null): number | null {
  if (value == null || !Number.isFinite(value) || value < 0) return null;
  return Math.round((value / 3_600_000) * 10) / 10;
}

function asleepHours(stage: Record<string, unknown> | null): number | null {
  if (!stage) return null;
  const light = asNumber(stage.total_light_sleep_time_milli);
  const sws = asNumber(stage.total_slow_wave_sleep_time_milli);
  const rem = asNumber(stage.total_rem_sleep_time_milli);
  if (light == null && sws == null && rem == null) {
    const inBed = asNumber(stage.total_in_bed_time_milli);
    if (inBed == null) return null;
    const awake = asNumber(stage.total_awake_time_milli) ?? 0;
    const noData = asNumber(stage.total_no_data_time_milli) ?? 0;
    return hoursFromMilli(Math.max(0, inBed - awake - noData));
  }
  return hoursFromMilli((light ?? 0) + (sws ?? 0) + (rem ?? 0));
}

function minutesBetween(start: string, end: string | null): number | null {
  if (!end) return null;
  const ms = Date.parse(end) - Date.parse(start);
  if (!Number.isFinite(ms) || ms < 0) return null;
  return Math.round(ms / 60_000);
}

function pickCycle(cycles: WhoopCycleRow[]): WhoopCycleRow | null {
  const scored = cycles.filter((row) => row.score_state === "SCORED");
  const pool = scored.length > 0 ? scored : cycles;
  return pool.slice().sort((a, b) => (a.start_at ?? "").localeCompare(b.start_at ?? "")).at(-1) ?? null;
}

function pickRecovery(rows: WhoopRecoveryRow[], cycle: WhoopCycleRow | null): WhoopRecoveryRow | null {
  if (cycle) {
    const match = rows.find((row) => row.cycle_id === cycle.id);
    if (match) return match;
  }
  return rows[0] ?? null;
}

function pickSleep(rows: WhoopSleepRow[], cycle: WhoopCycleRow | null): WhoopSleepRow | null {
  const nights = rows.filter((row) => !row.nap);
  if (cycle?.sleep_id) {
    const linked = nights.find((row) => row.id === cycle.sleep_id);
    if (linked) return linked;
  }
  if (cycle) {
    const same = nights.find((row) => row.cycle_id === cycle.id);
    if (same) return same;
  }
  return nights[0] ?? null;
}

function shapeWorkout(row: WhoopWorkoutRow): WhoopDayWorkout {
  return {
    id: row.id,
    sport: row.sport_name,
    start: row.start_at,
    end: row.end_at,
    minutes: row.duration_min,
    strain: row.strain,
    kcal: row.kcal,
    avg_hr: row.average_heart_rate,
    max_hr: row.max_heart_rate,
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function asNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function asString(value: unknown): string | null {
  if (typeof value === "string" && value.trim() !== "") return value;
  return null;
}

function asId(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return asString(value);
}
