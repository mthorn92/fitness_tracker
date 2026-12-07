import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { GET as callback } from "../app/api/whoop/callback/route";
import { GET as connect } from "../app/api/whoop/connect/route";
import { GET as daily } from "../app/api/whoop/daily/route";
import { GET as statusRoute } from "../app/api/whoop/status/route";
import {
  loadWhoopDaily,
  parseWhoopRange,
  parseWhoopRefresh,
  refreshWhoopAccessToken,
  saveWhoopConnection,
} from "./whoop";
import { whoopAuthorizeUrl, WHOOP_SCOPES } from "./whoop-oauth";
import {
  WHOOP_REFRESH_SKEW_MS,
  withFreshWhoopAccess,
  type WhoopAccess,
  type WhoopTokenState,
  type WhoopTokenUpdate,
} from "./whoop-refresh";
import {
  kcalFromKilojoule,
  parseCycleRecord,
  parseRecoveryRecord,
  parseSleepRecord,
  parseWorkoutRecord,
  shapeWhoopDays,
  wakingDateFromStart,
} from "./whoop-shape";
import { readWhoopStatus } from "./whoop-store";

process.env.FITNESS_PGLITE_MEMORY = "1";
process.env.LOG_API_TOKEN = "whoop-test-log-token";

const auth = { authorization: "Bearer whoop-test-log-token" };

describe("whoop", { concurrency: false }, () => {
  test("kilojoules become kcal and a day keeps the response field names", () => {
    assert.equal(kcalFromKilojoule(5740.2476), 1372);
    assert.equal(kcalFromKilojoule(11454.552), 2738);
    assert.equal(kcalFromKilojoule(1297.04), 310);
    assert.equal(kcalFromKilojoule(null), null);

    assert.equal(wakingDateFromStart("2026-11-08T10:33:01.160Z"), "2026-11-09");
    assert.equal(wakingDateFromStart("2026-11-07T11:04:04.570Z"), "2026-11-08");
    assert.equal(wakingDateFromStart("2026-11-06T11:39:02.260Z"), "2026-11-07");
    assert.equal(wakingDateFromStart("2026-11-05T10:58:07.260Z"), "2026-11-06");
    assert.equal(wakingDateFromStart("2026-11-09T20:15:00.000Z"), "2026-11-10");
    assert.equal(wakingDateFromStart("2026-11-08T21:00:00.000Z"), "2026-11-09");

    const open = parseCycleRecord({
      id: 1939583520,
      start: "2026-11-08T10:33:01.160Z",
      end: null,
      timezone_offset: "+11:00",
      score_state: "SCORED",
      score: { strain: 0.86374724, kilojoule: 5740.2476, average_heart_rate: 67, max_heart_rate: 111 },
    });
    const closed = parseCycleRecord({
      id: 1936971355,
      start: "2026-11-07T11:04:04.570Z",
      end: "2026-11-08T10:33:01.160Z",
      timezone_offset: "+11:00",
      score_state: "SCORED",
      score: { strain: 14.543842, kilojoule: 11454.552, average_heart_rate: 77, max_heart_rate: 184 },
    });
    const pending = parseCycleRecord({
      id: 42,
      start: "2026-11-06T11:39:02.260Z",
      end: "2026-11-07T11:04:04.570Z",
      score_state: "PENDING",
      score: { strain: 1, kilojoule: 418.4, average_heart_rate: 60, max_heart_rate: 100 },
    });
    assert.ok(open && closed && pending);
    assert.equal(open.waking_date, "2026-11-09");
    assert.equal(open.kcal, 1372);
    assert.equal(closed.kcal, 2738);
    assert.equal(pending.kcal, 100);

    const recovery = parseRecoveryRecord(
      {
        cycle_id: 1939583520,
        sleep_id: "sleep-1",
        score_state: "SCORED",
        score: {
          recovery_score: 64,
          resting_heart_rate: 55,
          hrv_rmssd_milli: 48.2,
          spo2_percentage: 96,
          skin_temp_celsius: 33.4,
        },
      },
      open.waking_date,
    );
    const sleep = parseSleepRecord(
      {
        id: "sleep-1",
        cycle_id: 1939583520,
        start: "2026-11-08T10:33:01.160Z",
        end: "2026-11-08T18:21:01.160Z",
        nap: false,
        score_state: "SCORED",
        score: {
          stage_summary: {
            total_in_bed_time_milli: 7.8 * 3_600_000,
            total_light_sleep_time_milli: 4.0 * 3_600_000,
            total_slow_wave_sleep_time_milli: 1.6 * 3_600_000,
            total_rem_sleep_time_milli: 1.5 * 3_600_000,
          },
          sleep_performance_percentage: 85,
          sleep_efficiency_percentage: 91,
          sleep_consistency_percentage: 70,
          respiratory_rate: 15.2,
        },
      },
      open.waking_date,
    );
    const nap = parseSleepRecord(
      {
        id: "nap-1",
        cycle_id: 1939583520,
        start: "2026-11-08T23:00:00.000Z",
        end: "2026-11-08T23:20:00.000Z",
        nap: true,
        score_state: "SCORED",
        score: { stage_summary: { total_in_bed_time_milli: 20 * 60_000 } },
      },
      open.waking_date,
    );
    const workout = parseWorkoutRecord({
      id: "workout-1",
      start: "2026-11-08T20:00:00.000Z",
      end: "2026-11-08T20:32:00.000Z",
      sport_name: "running",
      score_state: "SCORED",
      score: { strain: 8.1, kilojoule: 1297.04, average_heart_rate: 140, max_heart_rate: 165 },
    });
    assert.ok(recovery && sleep && nap && workout);
    assert.equal(sleep.asleep_hours, 7.1);
    assert.equal(sleep.in_bed_hours, 7.8);
    assert.equal(workout.date, "2026-11-09");
    assert.equal(workout.duration_min, 32);
    assert.equal(workout.kcal, 310);

    const days = shapeWhoopDays({
      cycles: [open, closed, pending],
      recovery: [recovery],
      sleep: [sleep, nap],
      workouts: [workout],
    });
    const today = days.find((day) => day.date === "2026-11-09");
    assert.ok(today);
    assert.equal(today.cycle_closed, false);
    assert.deepEqual(today, {
      date: "2026-11-09",
      cycle_id: "1939583520",
      start: "2026-11-08T10:33:01.160Z",
      end: null,
      cycle_closed: false,
      kcal: 1372,
      strain: 0.86374724,
      avg_hr: 67,
      max_hr: 111,
      recovery_pct: 64,
      resting_hr: 55,
      hrv_ms: 48.2,
      spo2_pct: 96,
      skin_temp_c: 33.4,
      sleep: {
        asleep_hours: 7.1,
        in_bed_hours: 7.8,
        performance_pct: 85,
        efficiency_pct: 91,
        consistency_pct: 70,
        respiratory_rate: 15.2,
      },
      workouts: [
        {
          id: "workout-1",
          sport: "running",
          start: "2026-11-08T20:00:00.000Z",
          end: "2026-11-08T20:32:00.000Z",
          minutes: 32,
          strain: 8.1,
          kcal: 310,
          avg_hr: 140,
          max_hr: 165,
        },
      ],
    });
    const yesterday = days.find((day) => day.date === "2026-11-08");
    assert.equal(yesterday?.cycle_closed, true);
    assert.equal(yesterday?.kcal, 2738);
    const pendingDay = days.find((day) => day.date === "2026-11-07");
    assert.equal(pendingDay?.cycle_closed, false);
    assert.equal(pendingDay?.end != null, true);

    const single = parseWhoopRange(new URL("http://localhost/api/whoop/daily?date=2026-12-06"));
    assert.deepEqual(single, { ok: true, from: "2026-12-06", to: "2026-12-06" });
    const month = parseWhoopRange(new URL("http://localhost/api/whoop/daily?from=2026-12-01&to=2026-12-31"));
    assert.equal(month.ok, true);
    const tooLong = parseWhoopRange(new URL("http://localhost/api/whoop/daily?from=2026-12-01&to=2027-01-01"));
    assert.deepEqual(tooLong, { ok: false, error: "range_too_long" });
    assert.deepEqual(parseWhoopRange(new URL("http://localhost/api/whoop/daily?date=2026-02-31")), {
      ok: false,
      error: "invalid_date",
    });

    const authorize = new URL(
      whoopAuthorizeUrl({
        clientId: "whoop-client",
        redirectUri: "https://training-log.apps.grok.bot/api/whoop/callback",
        state: "abc",
      }),
    );
    assert.equal(authorize.origin + authorize.pathname, "https://api.prod.whoop.com/oauth/oauth2/auth");
    assert.equal(authorize.searchParams.get("scope"), WHOOP_SCOPES);
    assert.equal(authorize.searchParams.get("client_id"), "whoop-client");
    assert.equal(authorize.search.includes("client_secret"), false);
  });

  test("a token inside the five minute window is refreshed and a later one is kept", async () => {
    const now = 1_700_000_000_000;
    let calls = 0;
    const state: WhoopTokenState = {
      accessToken: "kept-access",
      refreshToken: "kept-refresh",
      expiresAtMs: now + WHOOP_REFRESH_SKEW_MS,
      scope: "offline",
      needsReauth: false,
    };
    const lock = async (
      body: (
        current: WhoopTokenState | null,
        persist: (update: WhoopTokenUpdate) => Promise<void>,
        markNeedsReauth: () => Promise<void>,
      ) => Promise<WhoopAccess>,
    ) => body(state, async () => {}, async () => {});
    const due = await withFreshWhoopAccess({
      now,
      lock,
      refresh: async () => {
        calls += 1;
        return {
          ok: true,
          token: { accessToken: "new-access", refreshToken: "new-refresh", expiresAtMs: now + 3_600_000, scope: "offline" },
        };
      },
    });
    assert.equal(calls, 1);
    assert.equal(due.ok && due.accessToken, "new-access");

    calls = 0;
    state.accessToken = "kept-access";
    state.expiresAtMs = now + WHOOP_REFRESH_SKEW_MS + 1;
    const fresh = await withFreshWhoopAccess({
      now,
      lock,
      refresh: async () => {
        calls += 1;
        return { ok: false, invalidGrant: false };
      },
    });
    assert.equal(calls, 0);
    assert.equal(fresh.ok && fresh.accessToken, "kept-access");
  });

  test("WHOOP routes return 503 when the client is not configured", async () => {
    const previous = { id: process.env.WHOOP_CLIENT_ID, secret: process.env.WHOOP_CLIENT_SECRET };
    delete process.env.WHOOP_CLIENT_ID;
    delete process.env.WHOOP_CLIENT_SECRET;
    try {
      const paths = [
        connect,
        (request: Request) => callback(request),
        statusRoute,
        daily,
      ];
      const urls = [
        "http://localhost/api/whoop/connect",
        "http://localhost/api/whoop/callback?code=one-time-code&state=abc",
        "http://localhost/api/whoop/status",
        "http://localhost/api/whoop/daily?date=2026-12-06",
      ];
      for (const [index, handler] of paths.entries()) {
        const response = await handler(new Request(urls[index] ?? "", { headers: auth }));
        assert.equal(response.status, 503);
        const text = await response.text();
        assert.deepEqual(JSON.parse(text), { error: "WHOOP not configured" });
        assert.equal(text.includes("one-time-code"), false);
        assert.equal(text.toLowerCase().includes("client_secret"), false);
      }
    } finally {
      restore("WHOOP_CLIENT_ID", previous.id);
      restore("WHOOP_CLIENT_SECRET", previous.secret);
    }
  });

  test("concurrent refresh calls make exactly one token request", async () => {
    process.env.WHOOP_CLIENT_ID = "whoop-client";
    process.env.WHOOP_CLIENT_SECRET = "whoop-test-secret";
    await saveWhoopConnection({
      accessToken: "old-access",
      refreshToken: "old-refresh",
      expiresAtMs: Date.now() - 60_000,
      scope: "offline",
    });

    let calls = 0;
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let signalEntered: () => void = () => {};
    const entered = new Promise<void>((resolve) => {
      signalEntered = resolve;
    });
    const refresh = async () => {
      calls += 1;
      if (calls === 1) {
        signalEntered();
        await gate;
      }
      return {
        ok: true as const,
        token: {
          accessToken: `access-${calls}`,
          refreshToken: `refresh-${calls}`,
          expiresAtMs: Date.now() + 60 * 60 * 1000,
          scope: "offline read:cycles",
        },
      };
    };

    const first = refreshWhoopAccessToken({ refresh });
    await entered;
    const second = refreshWhoopAccessToken({ refresh });
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.equal(calls, 1);
    release();
    const [left, right] = await Promise.all([first, second]);
    assert.equal(calls, 1);
    assert.equal(left.ok && left.accessToken, "access-1");
    assert.equal(right.ok && right.accessToken, "access-1");

    const status = await readWhoopStatus();
    assert.equal(status.connected, true);
    assert.equal(status.needs_reauth, false);
    assert.equal(status.scope, "offline read:cycles");
    const encoded = JSON.stringify(status);
    assert.equal(encoded.includes("old-refresh"), false);
    assert.equal(encoded.includes("refresh-1"), false);
    assert.equal(encoded.includes("access-1"), false);
    assert.equal(encoded.includes("whoop-test-secret"), false);
  });

  test("invalid_grant marks reauth and the next call does not refresh again", async () => {
    process.env.WHOOP_CLIENT_ID = "whoop-client";
    process.env.WHOOP_CLIENT_SECRET = "whoop-test-secret";
    await saveWhoopConnection({
      accessToken: "stale-access",
      refreshToken: "stale-refresh-value",
      expiresAtMs: Date.now() - 1_000,
      scope: "offline read:recovery",
    });
    let calls = 0;
    const first = await refreshWhoopAccessToken({
      refresh: async () => {
        calls += 1;
        return { ok: false, invalidGrant: true };
      },
    });
    assert.deepEqual(first, { ok: false, error: "needs_reauth" });
    const second = await refreshWhoopAccessToken({
      refresh: async () => {
        calls += 1;
        return {
          ok: true,
          token: {
            accessToken: "should-not-save",
            refreshToken: "should-not-save",
            expiresAtMs: Date.now() + 3_600_000,
            scope: "offline",
          },
        };
      },
    });
    assert.deepEqual(second, { ok: false, error: "needs_reauth" });
    assert.equal(calls, 1);
    const response = await statusRoute(new Request("http://localhost/api/whoop/status", { headers: auth }));
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.configured, true);
    assert.equal(body.connected, false);
    assert.equal(body.needs_reauth, true);
    assert.equal(body.scope, "offline read:recovery");
    const text = JSON.stringify(body);
    assert.equal(text.includes("stale-refresh-value"), false);
    assert.equal(text.includes("stale-access"), false);
    assert.equal(text.includes("whoop-test-secret"), false);
  });

  test("parseWhoopRefresh leaves refresh=0, default sync and auto unchanged for other values", () => {
    assert.equal(parseWhoopRefresh("0"), false);
    assert.equal(parseWhoopRefresh("auto"), "auto");
    assert.equal(parseWhoopRefresh(null), true);
    assert.equal(parseWhoopRefresh(""), true);
    assert.equal(parseWhoopRefresh("1"), true);
  });

  test("a mocked WHOOP sync upserts rows and a later failure still returns them", async () => {
    process.env.WHOOP_CLIENT_ID = "whoop-client";
    process.env.WHOOP_CLIENT_SECRET = "whoop-test-secret";
    await saveWhoopConnection({
      accessToken: "live-access-token",
      refreshToken: "live-refresh-token",
      expiresAtMs: Date.now() + 60 * 60 * 1000,
      scope: "offline",
    });
    let cyclePages = 0;
    const fetchImpl: typeof fetch = async (input) => {
      const url = href(input);
      assert.equal(url.includes("oauth/oauth2/token"), false);
      assert.equal(url.includes("live-refresh-token"), false);
      if (url.includes("/developer/v2/cycle")) {
        cyclePages += 1;
        if (cyclePages === 1) {
          return jsonResponse({
            records: [
              {
                id: 501,
                start: "2026-12-05T10:30:00.000Z",
                end: "2026-12-06T10:30:00.000Z",
                timezone_offset: "+11:00",
                score_state: "SCORED",
                score: { strain: 12.4, kilojoule: 12091.76, average_heart_rate: 70, max_heart_rate: 160 },
              },
            ],
            next_token: "page-2",
          });
        }
        assert.equal(new URL(url).searchParams.get("nextToken"), "page-2");
        return jsonResponse({ records: [], next_token: null });
      }
      if (url.includes("/developer/v2/recovery")) {
        return jsonResponse({
          records: [
            {
              cycle_id: 501,
              sleep_id: "sleep-501",
              score_state: "SCORED",
              score: {
                recovery_score: 64,
                resting_heart_rate: 55,
                hrv_rmssd_milli: 48.2,
                spo2_percentage: 96,
                skin_temp_celsius: 33.4,
              },
            },
          ],
        });
      }
      if (url.includes("/developer/v2/activity/sleep")) {
        return jsonResponse({
          records: [
            {
              id: "sleep-501",
              cycle_id: 501,
              start: "2026-12-05T10:30:00.000Z",
              end: "2026-12-05T18:18:00.000Z",
              nap: false,
              score_state: "SCORED",
              score: {
                stage_summary: {
                  total_in_bed_time_milli: 7.8 * 3_600_000,
                  total_light_sleep_time_milli: 4 * 3_600_000,
                  total_slow_wave_sleep_time_milli: 1.6 * 3_600_000,
                  total_rem_sleep_time_milli: 1.5 * 3_600_000,
                },
                sleep_performance_percentage: 85,
                sleep_efficiency_percentage: 91,
                sleep_consistency_percentage: 70,
                respiratory_rate: 15.2,
              },
            },
          ],
        });
      }
      if (url.includes("/developer/v2/activity/workout")) {
        return jsonResponse({
          records: [
            {
              id: "run-501",
              start: "2026-12-05T20:00:00.000Z",
              end: "2026-12-05T20:32:00.000Z",
              sport_name: "running",
              score_state: "SCORED",
              score: { strain: 8.1, kilojoule: 1297.04, average_heart_rate: 140, max_heart_rate: 165 },
            },
          ],
        });
      }
      throw new Error("unexpected_url");
    };

    const baseNow = Date.parse("2026-12-06T12:00:00.000Z");
    const synced = await loadWhoopDaily("2026-12-06", "2026-12-06", { sync: true, fetchImpl, now: baseNow });
    assert.equal(cyclePages, 2);
    assert.equal(synced.connected, true);
    assert.equal(synced.sync.ok, true);
    if (synced.sync.ok && "synced_at" in synced.sync) assert.match(synced.sync.synced_at, /^\d{4}-\d{2}-\d{2}T/);
    assert.equal(synced.days.length, 1);
    assert.equal(synced.days[0]?.date, "2026-12-06");
    assert.equal(synced.days[0]?.cycle_closed, true);
    assert.equal(synced.days[0]?.kcal, 2890);
    assert.equal(synced.days[0]?.sleep?.asleep_hours, 7.1);
    assert.equal(synced.days[0]?.workouts[0]?.minutes, 32);
    assert.equal(synced.days[0]?.workouts[0]?.kcal, 310);
    const syncedText = JSON.stringify(synced);
    assert.equal(syncedText.includes("live-access-token"), false);
    assert.equal(syncedText.includes("live-refresh-token"), false);

    const failed = await loadWhoopDaily("2026-12-06", "2026-12-06", {
      sync: true,
      fetchImpl: async () => {
        throw new Error("network down");
      },
    });
    assert.deepEqual(failed.sync, { ok: false, error: "whoop_unavailable" });
    assert.equal(failed.days[0]?.kcal, 2890);
    assert.equal(JSON.stringify(failed).includes("network down"), false);

    let called = false;
    const skipped = await loadWhoopDaily("2026-12-06", "2026-12-06", {
      sync: false,
      fetchImpl: async () => {
        called = true;
        throw new Error("should not be called");
      },
    });
    assert.equal(called, false);
    assert.deepEqual(skipped.sync, { ok: true, skipped: true });
    assert.equal(skipped.days[0]?.cycle_id, "501");

    const cyclesBeforeAuto = cyclePages;
    const freshAuto = await loadWhoopDaily("2026-12-06", "2026-12-06", {
      sync: "auto",
      fetchImpl: async () => {
        throw new Error("should not refresh yet");
      },
      now: baseNow + 10 * 60 * 1000,
    });
    assert.equal(cyclePages, cyclesBeforeAuto);
    assert.deepEqual(freshAuto.sync, { ok: true, skipped: true });

    cyclePages = 0;
    const staleAuto = await loadWhoopDaily("2026-12-06", "2026-12-06", {
      sync: "auto",
      fetchImpl,
      now: baseNow + 20 * 60 * 1000,
    });
    assert.ok(cyclePages >= 2);
    assert.equal(staleAuto.sync.ok, true);
    assert.equal(staleAuto.days[0]?.kcal, 2890);
  });
});

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function href(input: Parameters<typeof fetch>[0]): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.toString();
  return input.url;
}

function restore(name: string, value: string | undefined) {
  if (value == null) delete process.env[name];
  else process.env[name] = value;
}
