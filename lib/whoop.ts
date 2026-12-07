import { shiftIsoDate } from "@/lib/format";
import {
  WHOOP_SCOPES,
  WHOOP_TOKEN_URL,
  whoopClientId,
  whoopClientSecret,
  whoopConfigured,
} from "@/lib/whoop-oauth";
import {
  withFreshWhoopAccess,
  type WhoopAccess,
  type WhoopAccessError,
  type WhoopTokenRequest,
  type WhoopTokenUpdate,
} from "@/lib/whoop-refresh";
import {
  parseCycleRecord,
  parseRecoveryRecord,
  parseSleepRecord,
  parseWorkoutRecord,
  shapeWhoopDays,
  type WhoopCycleRow,
  type WhoopDay,
  type WhoopRecoveryRow,
  type WhoopSleepRow,
  type WhoopWorkoutRow,
} from "@/lib/whoop-shape";
import {
  readCycleWakingDates,
  readWhoopDaySyncMap,
  readWhoopRows,
  readWhoopStatus,
  setWhoopLastSync,
  touchWhoopDaySyncRange,
  upsertWhoopRows,
  withWhoopLock,
} from "@/lib/whoop-store";

const WHOOP_AUTO_REFRESH_MS = 15 * 60 * 1000;

export type WhoopRefreshMode = boolean | "auto";

export function parseWhoopRefresh(refresh: string | null): WhoopRefreshMode {
  if (refresh === "0") return false;
  if (refresh === "auto") return "auto";
  return true;
}

const CYCLE_PATH = "/developer/v2/cycle";
const RECOVERY_PATH = "/developer/v2/recovery";
const SLEEP_PATH = "/developer/v2/activity/sleep";
const WORKOUT_PATH = "/developer/v2/activity/workout";

export type WhoopSync =
  | { ok: true; synced_at: string }
  | { ok: true; skipped: true }
  | { ok: false; error: "not_connected" | "needs_reauth" | "whoop_unavailable" };

export type WhoopDailyResponse = {
  connected: boolean;
  sync: WhoopSync;
  days: WhoopDay[];
};

export function parseWhoopRange(
  url: URL,
): { ok: true; from: string; to: string } | { ok: false; error: "invalid_date" | "range_too_long" } {
  const date = url.searchParams.get("date")?.trim() ?? "";
  const from = url.searchParams.get("from")?.trim() ?? "";
  const to = url.searchParams.get("to")?.trim() ?? "";
  if (date !== "") {
    if (!isIsoDate(date) || from !== "" || to !== "") return { ok: false, error: "invalid_date" };
    return { ok: true, from: date, to: date };
  }
  if (!isIsoDate(from) || !isIsoDate(to) || from > to) return { ok: false, error: "invalid_date" };
  if (inclusiveDays(from, to) > 31) return { ok: false, error: "range_too_long" };
  return { ok: true, from, to };
}

export async function exchangeWhoopCode(
  code: string,
  redirectUri: string,
  fetchImpl: typeof fetch = fetch,
): Promise<"saved" | "invalid" | "unconfigured"> {
  if (!whoopConfigured()) return "unconfigured";
  const outcome = await requestToken(
    new URLSearchParams({
      grant_type: "authorization_code",
      code,
      client_id: whoopClientId(),
      client_secret: whoopClientSecret(),
      redirect_uri: redirectUri,
      scope: WHOOP_SCOPES,
    }),
    fetchImpl,
  );
  if (!outcome.ok) return "invalid";
  await saveWhoopConnection(outcome.token);
  return "saved";
}

export async function saveWhoopConnection(token: WhoopTokenUpdate): Promise<void> {
  await withWhoopLock(async (_state, persist) => {
    await persist(token);
  });
}

export async function refreshWhoopAccessToken(options?: {
  now?: number;
  force?: boolean;
  fetchImpl?: typeof fetch;
  refresh?: (refreshToken: string) => Promise<WhoopTokenRequest>;
}): Promise<WhoopAccess> {
  const fetchImpl = options?.fetchImpl ?? fetch;
  return withFreshWhoopAccess({
    now: options?.now ?? Date.now(),
    force: options?.force,
    lock: (body) => withWhoopLock(body),
    refresh: (refreshToken) => options?.refresh?.(refreshToken) ?? refreshWithWhoop(refreshToken, fetchImpl),
  });
}

export async function loadWhoopDaily(
  from: string,
  to: string,
  options: { sync: WhoopRefreshMode; fetchImpl?: typeof fetch; now?: number },
): Promise<WhoopDailyResponse> {
  const now = options.now ?? Date.now();
  const shouldSync =
    options.sync === true
      ? true
      : options.sync === "auto"
        ? await whoopRangeNeedsRefresh(from, to, now)
        : false;
  let sync: WhoopSync;
  if (!shouldSync) {
    sync = { ok: true, skipped: true };
  } else {
    try {
      const result = await syncWhoopRange(from, to, options);
      sync = result.ok ? { ok: true, synced_at: result.synced_at } : { ok: false, error: publicSyncError(result.error) };
    } catch {
      sync = { ok: false, error: "whoop_unavailable" };
    }
  }
  const [rows, status] = await Promise.all([readWhoopRows(from, to), readWhoopStatus()]);
  return { connected: status.connected, sync, days: shapeWhoopDays(rows) };
}

async function whoopRangeNeedsRefresh(from: string, to: string, now: number): Promise<boolean> {
  const syncMap = await readWhoopDaySyncMap(from, to);
  let date = from;
  while (date <= to) {
    const syncedAt = syncMap.get(date);
    if (!syncedAt) return true;
    const syncedMs = Date.parse(syncedAt);
    if (!Number.isFinite(syncedMs) || now - syncedMs > WHOOP_AUTO_REFRESH_MS) return true;
    if (date === to) break;
    date = shiftIsoDate(date, 1);
  }
  return false;
}

async function syncWhoopRange(
  from: string,
  to: string,
  options: { fetchImpl?: typeof fetch; now?: number },
): Promise<{ ok: true; synced_at: string } | { ok: false; error: WhoopAccessError | "whoop_unavailable" }> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const window = apiWindow(from, to);
  let access = await refreshWhoopAccessToken({ now: options.now, fetchImpl });
  if (!access.ok) return access;
  try {
    return await pullAndStore(access.accessToken, window, from, to, fetchImpl, options.now);
  } catch (error) {
    if (!(error instanceof WhoopHttpError) || error.code !== "unauthorized") {
      return { ok: false, error: "whoop_unavailable" };
    }
  }
  access = await refreshWhoopAccessToken({ now: options.now, fetchImpl, force: true });
  if (!access.ok) return access;
  try {
    return await pullAndStore(access.accessToken, window, from, to, fetchImpl, options.now);
  } catch {
    return { ok: false, error: "whoop_unavailable" };
  }
}

async function pullAndStore(
  accessToken: string,
  window: { start: string; end: string },
  from: string,
  to: string,
  fetchImpl: typeof fetch,
  now?: number,
): Promise<{ ok: true; synced_at: string }> {
  const [cyclesRaw, recoveryRaw, sleepRaw, workoutsRaw] = await Promise.all([
    fetchCollection(CYCLE_PATH, accessToken, window, fetchImpl),
    fetchCollection(RECOVERY_PATH, accessToken, window, fetchImpl),
    fetchCollection(SLEEP_PATH, accessToken, window, fetchImpl),
    fetchCollection(WORKOUT_PATH, accessToken, window, fetchImpl),
  ]);
  const cycles = cyclesRaw.map(parseCycleRecord).filter((row): row is WhoopCycleRow => row != null);
  const wakingByCycle = new Map(cycles.map((cycle) => [cycle.id, cycle.waking_date]));
  const missing: string[] = [];
  for (const item of [...recoveryRaw, ...sleepRaw]) {
    const cycleId = asId(asRecord(item)?.cycle_id);
    if (cycleId && !wakingByCycle.has(cycleId) && !missing.includes(cycleId)) missing.push(cycleId);
  }
  if (missing.length > 0) {
    const known = await readCycleWakingDates(missing);
    for (const [id, date] of known) wakingByCycle.set(id, date);
  }
  const recovery = recoveryRaw
    .map((item) => parseRecoveryRecord(item, wakingByCycle.get(asId(asRecord(item)?.cycle_id) ?? "") ?? null))
    .filter((row): row is WhoopRecoveryRow => row != null);
  const sleep = sleepRaw
    .map((item) => parseSleepRecord(item, wakingByCycle.get(asId(asRecord(item)?.cycle_id) ?? "") ?? null))
    .filter((row): row is WhoopSleepRow => row != null);
  for (const cycle of cycles) {
    if (cycle.sleep_id) continue;
    const night = sleep.find((row) => row.cycle_id === cycle.id && !row.nap);
    if (night) cycle.sleep_id = night.id;
  }
  const workouts = workoutsRaw.map(parseWorkoutRecord).filter((row): row is WhoopWorkoutRow => row != null);
  await upsertWhoopRows({ cycles, recovery, sleep, workouts });
  const synced_at = new Date(now ?? Date.now()).toISOString();
  await setWhoopLastSync(synced_at);
  await touchWhoopDaySyncRange(from, to, synced_at);
  return { ok: true, synced_at };
}

async function fetchCollection(
  path: string,
  accessToken: string,
  window: { start: string; end: string },
  fetchImpl: typeof fetch,
): Promise<unknown[]> {
  const records: unknown[] = [];
  const seen = new Set<string>();
  let nextToken: string | null = null;
  for (let page = 0; page < 40; page += 1) {
    const url = new URL(path, "https://api.prod.whoop.com");
    url.searchParams.set("limit", "25");
    url.searchParams.set("start", window.start);
    url.searchParams.set("end", window.end);
    if (nextToken) url.searchParams.set("nextToken", nextToken);
    const response = await fetchImpl(url, {
      headers: { authorization: `Bearer ${accessToken}` },
      cache: "no-store",
    });
    if (response.status === 401) throw new WhoopHttpError("unauthorized");
    if (!response.ok) throw new WhoopHttpError("unavailable");
    const root = asRecord(await readJson(response));
    const batch = root && Array.isArray(root.records) ? root.records : null;
    if (!batch) throw new WhoopHttpError("unavailable");
    records.push(...batch);
    const token = root ? asString(root.next_token) ?? asString(root.nextToken) : null;
    if (!token || seen.has(token)) break;
    seen.add(token);
    nextToken = token;
  }
  return records;
}

async function refreshWithWhoop(refreshToken: string, fetchImpl: typeof fetch): Promise<WhoopTokenRequest> {
  if (!whoopConfigured()) return { ok: false, invalidGrant: false };
  return requestToken(
    new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
      client_id: whoopClientId(),
      client_secret: whoopClientSecret(),
      scope: WHOOP_SCOPES,
    }),
    fetchImpl,
  );
}

async function requestToken(body: URLSearchParams, fetchImpl: typeof fetch): Promise<WhoopTokenRequest> {
  let response: Response;
  try {
    response = await fetchImpl(WHOOP_TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
      cache: "no-store",
    });
  } catch {
    return { ok: false, invalidGrant: false };
  }
  const root = asRecord(await readJson(response));
  const error = root && typeof root.error === "string" ? root.error : "";
  if (error === "invalid_grant") return { ok: false, invalidGrant: true };
  if (!response.ok || !root) return { ok: false, invalidGrant: false };
  const accessToken = typeof root.access_token === "string" ? root.access_token.trim() : "";
  const refreshToken = typeof root.refresh_token === "string" ? root.refresh_token.trim() : "";
  if (accessToken === "" || refreshToken === "") return { ok: false, invalidGrant: false };
  const expiresIn = typeof root.expires_in === "number" ? root.expires_in : Number(root.expires_in);
  const expiresAtMs = Date.now() + (Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 3600) * 1000;
  const scope = typeof root.scope === "string" && root.scope.trim() !== "" ? root.scope.trim() : WHOOP_SCOPES;
  return { ok: true, token: { accessToken, refreshToken, expiresAtMs, scope } };
}

function publicSyncError(
  error: WhoopAccessError | "whoop_unavailable",
): "not_connected" | "needs_reauth" | "whoop_unavailable" {
  if (error === "refresh_failed") return "whoop_unavailable";
  return error;
}

function apiWindow(from: string, to: string): { start: string; end: string } {
  return {
    start: `${shiftIsoDate(from, -2)}T00:00:00.000Z`,
    end: `${shiftIsoDate(to, 2)}T00:00:00.000Z`,
  };
}

function inclusiveDays(from: string, to: string): number {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  return Math.round((end - start) / 86_400_000) + 1;
}

function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

class WhoopHttpError extends Error {
  constructor(readonly code: "unauthorized" | "unavailable") {
    super(code);
  }
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function asString(value: unknown): string | null {
  if (typeof value === "string" && value.trim() !== "") return value;
  return null;
}

function asId(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return asString(value);
}
