import { sql, withTransaction } from "@/lib/db";
import { shiftIsoDate } from "@/lib/format";
import { whoopConfigured } from "@/lib/whoop-oauth";
import type { WhoopTokenState, WhoopTokenUpdate } from "@/lib/whoop-refresh";
import type { WhoopCycleRow, WhoopRecoveryRow, WhoopSleepRow, WhoopWorkoutRow } from "@/lib/whoop-shape";

const TOKEN_ID = "default";

export type WhoopStatus = {
  configured: boolean;
  connected: boolean;
  needs_reauth: boolean;
  scope: string | null;
  last_sync_at: string | null;
  token_expires_at: string | null;
};

type LockBody<T> = (
  state: WhoopTokenState | null,
  persist: (update: WhoopTokenUpdate) => Promise<void>,
  markNeedsReauth: () => Promise<void>,
) => Promise<T>;

/**
 * Serialises token rotation. The advisory lock covers the empty-table case;
 * FOR UPDATE covers two database connections refreshing the same row.
 * The new refresh token is written before the callback returns, still inside the transaction.
 */
export async function withWhoopLock<T>(body: LockBody<T>): Promise<T> {
  return withTransaction(async (query) => {
    await query("select pg_advisory_xact_lock(87261016::bigint)");
    const rows = await query<TokenRow>(
      `select access_token, refresh_token, expires_at, scope, needs_reauth
       from whoop_token where id = $1 for update`,
      [TOKEN_ID],
    );
    const state = rows[0] ? mapToken(rows[0]) : null;
    return body(
      state,
      async (update) => {
        await query(
          `insert into whoop_token (id, access_token, refresh_token, expires_at, scope, needs_reauth, updated_at)
           values ($1, $2, $3, $4, $5, false, now())
           on conflict (id) do update set
             access_token = excluded.access_token,
             refresh_token = excluded.refresh_token,
             expires_at = excluded.expires_at,
             scope = excluded.scope,
             needs_reauth = false,
             updated_at = now()`,
          [TOKEN_ID, update.accessToken, update.refreshToken, new Date(update.expiresAtMs).toISOString(), update.scope],
        );
      },
      async () => {
        await query("update whoop_token set needs_reauth = true, updated_at = now() where id = $1", [TOKEN_ID]);
      },
    );
  });
}

export async function readWhoopStatus(): Promise<WhoopStatus> {
  const rows = await sql<StatusRow>(
    `select
       (refresh_token is not null and length(btrim(refresh_token)) > 0) as has_refresh,
       needs_reauth,
       scope,
       last_sync_at,
       expires_at
     from whoop_token where id = $1`,
    [TOKEN_ID],
  );
  const row = rows[0];
  const needsReauth = row ? bool(row.needs_reauth) : false;
  const hasRefresh = row ? bool(row.has_refresh) : false;
  return {
    configured: whoopConfigured(),
    connected: hasRefresh && !needsReauth,
    needs_reauth: needsReauth,
    scope: row && typeof row.scope === "string" && row.scope.trim() !== "" ? row.scope : null,
    last_sync_at: iso(row?.last_sync_at),
    token_expires_at: iso(row?.expires_at),
  };
}

export async function readCycleWakingDates(ids: string[]): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  if (ids.length === 0) return found;
  const placeholders = ids.map((_, index) => `$${index + 1}`).join(", ");
  const rows = await sql<{ id: string; waking_date: string }>(
    `select id, waking_date from whoop_cycles where id in (${placeholders})`,
    ids,
  );
  for (const row of rows) {
    if (typeof row.id === "string" && typeof row.waking_date === "string") found.set(row.id, row.waking_date);
  }
  return found;
}

export async function readWhoopRows(from: string, to: string): Promise<{
  cycles: WhoopCycleRow[];
  recovery: WhoopRecoveryRow[];
  sleep: WhoopSleepRow[];
  workouts: WhoopWorkoutRow[];
}> {
  const [cycles, recovery, sleep, workouts] = await Promise.all([
    sql<Record<string, unknown>>(
      `select id, waking_date, start_at, end_at, timezone_offset, strain, kilojoule, kcal,
              average_heart_rate, max_heart_rate, step_count, score_state, updated_at, sleep_id
       from whoop_cycles where waking_date >= $1 and waking_date <= $2
       order by waking_date, start_at`,
      [from, to],
    ),
    sql<Record<string, unknown>>(
      `select cycle_id, sleep_id, waking_date, recovery_score, resting_heart_rate,
              hrv_rmssd_milli, spo2_percentage, skin_temp_celsius, score_state, updated_at
       from whoop_recovery where waking_date >= $1 and waking_date <= $2`,
      [from, to],
    ),
    sql<Record<string, unknown>>(
      `select id, cycle_id, waking_date, start_at, end_at, timezone_offset, nap,
              asleep_hours, in_bed_hours, sleep_performance_percentage,
              sleep_consistency_percentage, sleep_efficiency_percentage,
              respiratory_rate, score_state, updated_at
       from whoop_sleep where waking_date >= $1 and waking_date <= $2`,
      [from, to],
    ),
    sql<Record<string, unknown>>(
      `select id, date, start_at, end_at, timezone_offset, sport_name, sport_id,
              duration_min, strain, kilojoule, kcal, average_heart_rate,
              max_heart_rate, score_state, updated_at
       from whoop_workouts where date >= $1 and date <= $2
       order by start_at`,
      [from, to],
    ),
  ]);
  return {
    cycles: cycles.map(mapCycle),
    recovery: recovery.map(mapRecovery),
    sleep: sleep.map(mapSleep),
    workouts: workouts.map(mapWorkout),
  };
}

export async function upsertWhoopRows(input: {
  cycles: WhoopCycleRow[];
  recovery: WhoopRecoveryRow[];
  sleep: WhoopSleepRow[];
  workouts: WhoopWorkoutRow[];
}): Promise<void> {
  for (const row of input.cycles) {
    await sql(
      `insert into whoop_cycles (
         id, waking_date, start_at, end_at, timezone_offset, strain, kilojoule, kcal,
         average_heart_rate, max_heart_rate, step_count, score_state, updated_at, sleep_id
       ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
       on conflict (id) do update set
         waking_date = excluded.waking_date,
         start_at = excluded.start_at,
         end_at = excluded.end_at,
         timezone_offset = excluded.timezone_offset,
         strain = excluded.strain,
         kilojoule = excluded.kilojoule,
         kcal = excluded.kcal,
         average_heart_rate = excluded.average_heart_rate,
         max_heart_rate = excluded.max_heart_rate,
         step_count = excluded.step_count,
         score_state = excluded.score_state,
         updated_at = excluded.updated_at,
         sleep_id = excluded.sleep_id`,
      [
        row.id,
        row.waking_date,
        row.start_at,
        row.end_at,
        row.timezone_offset,
        row.strain,
        row.kilojoule,
        row.kcal,
        row.average_heart_rate,
        row.max_heart_rate,
        row.step_count,
        row.score_state,
        row.updated_at,
        row.sleep_id,
      ],
    );
  }
  for (const row of input.recovery) {
    await sql(
      `insert into whoop_recovery (
         cycle_id, sleep_id, waking_date, recovery_score, resting_heart_rate,
         hrv_rmssd_milli, spo2_percentage, skin_temp_celsius, score_state, updated_at
       ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       on conflict (cycle_id) do update set
         sleep_id = excluded.sleep_id,
         waking_date = excluded.waking_date,
         recovery_score = excluded.recovery_score,
         resting_heart_rate = excluded.resting_heart_rate,
         hrv_rmssd_milli = excluded.hrv_rmssd_milli,
         spo2_percentage = excluded.spo2_percentage,
         skin_temp_celsius = excluded.skin_temp_celsius,
         score_state = excluded.score_state,
         updated_at = excluded.updated_at`,
      [
        row.cycle_id,
        row.sleep_id,
        row.waking_date,
        row.recovery_score,
        row.resting_heart_rate,
        row.hrv_rmssd_milli,
        row.spo2_percentage,
        row.skin_temp_celsius,
        row.score_state,
        row.updated_at,
      ],
    );
  }
  for (const row of input.sleep) {
    await sql(
      `insert into whoop_sleep (
         id, cycle_id, waking_date, start_at, end_at, timezone_offset, nap,
         asleep_hours, in_bed_hours, sleep_performance_percentage,
         sleep_consistency_percentage, sleep_efficiency_percentage,
         respiratory_rate, score_state, updated_at
       ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
       on conflict (id) do update set
         cycle_id = excluded.cycle_id,
         waking_date = excluded.waking_date,
         start_at = excluded.start_at,
         end_at = excluded.end_at,
         timezone_offset = excluded.timezone_offset,
         nap = excluded.nap,
         asleep_hours = excluded.asleep_hours,
         in_bed_hours = excluded.in_bed_hours,
         sleep_performance_percentage = excluded.sleep_performance_percentage,
         sleep_consistency_percentage = excluded.sleep_consistency_percentage,
         sleep_efficiency_percentage = excluded.sleep_efficiency_percentage,
         respiratory_rate = excluded.respiratory_rate,
         score_state = excluded.score_state,
         updated_at = excluded.updated_at`,
      [
        row.id,
        row.cycle_id,
        row.waking_date,
        row.start_at,
        row.end_at,
        row.timezone_offset,
        row.nap,
        row.asleep_hours,
        row.in_bed_hours,
        row.sleep_performance_percentage,
        row.sleep_consistency_percentage,
        row.sleep_efficiency_percentage,
        row.respiratory_rate,
        row.score_state,
        row.updated_at,
      ],
    );
  }
  for (const row of input.workouts) {
    await sql(
      `insert into whoop_workouts (
         id, date, start_at, end_at, timezone_offset, sport_name, sport_id,
         duration_min, strain, kilojoule, kcal, average_heart_rate,
         max_heart_rate, score_state, updated_at
       ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
       on conflict (id) do update set
         date = excluded.date,
         start_at = excluded.start_at,
         end_at = excluded.end_at,
         timezone_offset = excluded.timezone_offset,
         sport_name = excluded.sport_name,
         sport_id = excluded.sport_id,
         duration_min = excluded.duration_min,
         strain = excluded.strain,
         kilojoule = excluded.kilojoule,
         kcal = excluded.kcal,
         average_heart_rate = excluded.average_heart_rate,
         max_heart_rate = excluded.max_heart_rate,
         score_state = excluded.score_state,
         updated_at = excluded.updated_at`,
      [
        row.id,
        row.date,
        row.start_at,
        row.end_at,
        row.timezone_offset,
        row.sport_name,
        row.sport_id,
        row.duration_min,
        row.strain,
        row.kilojoule,
        row.kcal,
        row.average_heart_rate,
        row.max_heart_rate,
        row.score_state,
        row.updated_at,
      ],
    );
  }
}

export async function readWhoopDaySyncMap(from: string, to: string): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  const rows = await sql<{ date: string; synced_at: Date | string }>(
    `select date, synced_at from whoop_day_sync where date >= $1 and date <= $2`,
    [from, to],
  );
  for (const row of rows) {
    const syncedAt = iso(row.synced_at);
    if (typeof row.date === "string" && syncedAt) found.set(row.date, syncedAt);
  }
  const cycleRows = await sql<{ waking_date: string; synced_at: Date | string | null }>(
    `select waking_date, max(updated_at) as synced_at
     from whoop_cycles where waking_date >= $1 and waking_date <= $2
     group by waking_date`,
    [from, to],
  );
  for (const row of cycleRows) {
    if (typeof row.waking_date !== "string" || found.has(row.waking_date)) continue;
    const isoAt = iso(row.synced_at);
    if (isoAt) found.set(row.waking_date, isoAt);
  }
  return found;
}

export async function touchWhoopDaySyncRange(from: string, to: string, syncedAtIso: string): Promise<void> {
  let date = from;
  while (date <= to) {
    await sql(
      `insert into whoop_day_sync (date, synced_at) values ($1, $2)
       on conflict (date) do update set synced_at = excluded.synced_at`,
      [date, syncedAtIso],
    );
    if (date === to) break;
    date = shiftIsoDate(date, 1);
  }
}

export async function setWhoopLastSync(syncedAtIso: string): Promise<void> {
  await sql("update whoop_token set last_sync_at = $2, updated_at = now() where id = $1", [TOKEN_ID, syncedAtIso]);
}

type TokenRow = {
  access_token: string | null;
  refresh_token: string | null;
  expires_at: Date | string | null;
  scope: string | null;
  needs_reauth: boolean | string | null;
};

type StatusRow = {
  has_refresh: boolean | string | null;
  needs_reauth: boolean | string | null;
  scope: string | null;
  last_sync_at: Date | string | null;
  expires_at: Date | string | null;
};

function mapToken(row: TokenRow): WhoopTokenState {
  const refresh = typeof row.refresh_token === "string" ? row.refresh_token.trim() : "";
  const access = typeof row.access_token === "string" ? row.access_token.trim() : "";
  return {
    accessToken: access === "" ? null : access,
    refreshToken: refresh === "" ? null : refresh,
    expiresAtMs: timeMs(row.expires_at),
    scope: typeof row.scope === "string" && row.scope.trim() !== "" ? row.scope : null,
    needsReauth: bool(row.needs_reauth),
  };
}

function mapCycle(row: Record<string, unknown>): WhoopCycleRow {
  return {
    id: text(row.id),
    waking_date: text(row.waking_date),
    start_at: optionalText(row.start_at),
    end_at: optionalText(row.end_at),
    timezone_offset: optionalText(row.timezone_offset),
    strain: optionalNum(row.strain),
    kilojoule: optionalNum(row.kilojoule),
    kcal: optionalNum(row.kcal),
    average_heart_rate: optionalNum(row.average_heart_rate),
    max_heart_rate: optionalNum(row.max_heart_rate),
    step_count: optionalNum(row.step_count),
    score_state: optionalText(row.score_state),
    updated_at: optionalText(row.updated_at),
    sleep_id: optionalText(row.sleep_id),
  };
}

function mapRecovery(row: Record<string, unknown>): WhoopRecoveryRow {
  return {
    cycle_id: text(row.cycle_id),
    sleep_id: optionalText(row.sleep_id),
    waking_date: text(row.waking_date),
    recovery_score: optionalNum(row.recovery_score),
    resting_heart_rate: optionalNum(row.resting_heart_rate),
    hrv_rmssd_milli: optionalNum(row.hrv_rmssd_milli),
    spo2_percentage: optionalNum(row.spo2_percentage),
    skin_temp_celsius: optionalNum(row.skin_temp_celsius),
    score_state: optionalText(row.score_state),
    updated_at: optionalText(row.updated_at),
  };
}

function mapSleep(row: Record<string, unknown>): WhoopSleepRow {
  return {
    id: text(row.id),
    cycle_id: optionalText(row.cycle_id),
    waking_date: text(row.waking_date),
    start_at: optionalText(row.start_at),
    end_at: optionalText(row.end_at),
    timezone_offset: optionalText(row.timezone_offset),
    nap: bool(row.nap),
    asleep_hours: optionalNum(row.asleep_hours),
    in_bed_hours: optionalNum(row.in_bed_hours),
    sleep_performance_percentage: optionalNum(row.sleep_performance_percentage),
    sleep_consistency_percentage: optionalNum(row.sleep_consistency_percentage),
    sleep_efficiency_percentage: optionalNum(row.sleep_efficiency_percentage),
    respiratory_rate: optionalNum(row.respiratory_rate),
    score_state: optionalText(row.score_state),
    updated_at: optionalText(row.updated_at),
  };
}

function mapWorkout(row: Record<string, unknown>): WhoopWorkoutRow {
  return {
    id: text(row.id),
    date: text(row.date),
    start_at: optionalText(row.start_at),
    end_at: optionalText(row.end_at),
    timezone_offset: optionalText(row.timezone_offset),
    sport_name: text(row.sport_name),
    sport_id: optionalNum(row.sport_id),
    duration_min: optionalNum(row.duration_min),
    strain: optionalNum(row.strain),
    kilojoule: optionalNum(row.kilojoule),
    kcal: optionalNum(row.kcal),
    average_heart_rate: optionalNum(row.average_heart_rate),
    max_heart_rate: optionalNum(row.max_heart_rate),
    score_state: optionalText(row.score_state),
    updated_at: optionalText(row.updated_at),
  };
}

function text(value: unknown): string {
  return value == null ? "" : String(value);
}

function optionalText(value: unknown): string | null {
  if (value == null) return null;
  const string = String(value);
  return string === "" ? null : string;
}

function optionalNum(value: unknown): number | null {
  if (value == null || value === "") return null;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function bool(value: unknown): boolean {
  return value === true || value === "t" || value === "true" || value === 1;
}

function timeMs(value: unknown): number | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.getTime();
  if (typeof value === "string" || typeof value === "number") {
    const date = new Date(value);
    if (!Number.isNaN(date.getTime())) return date.getTime();
  }
  return null;
}

function iso(value: unknown): string | null {
  const ms = timeMs(value);
  return ms == null ? null : new Date(ms).toISOString();
}
