# Training log

A mobile-first personal fitness dashboard. **You log through a Grok Bot.** The website is for checking the day, not typing meals in.

The bot writes to a **database**. On your computer that is a local Postgres file (PGlite in `.data/`). When the app is published, Cursor provides a hosted Postgres database.

Your existing sample log is imported once so daily calories, macros and water match the current tracker.

WHOOP rows live in the database. The Recover tab reads those stored rows. The server can refresh them from WHOOP (see below). The dashboard also shows today's workout from the 8-week plan. Logging a session does not change the food budget.

## Run it on your computer

You need [Node.js](https://nodejs.org/) 20 or newer.

```bash
npm install
npm run dev
```

Then open [http://localhost:3000](http://localhost:3000).

```bash
npm run lint
npm run build
npm run verify-import
```

`verify-import` checks that 9 Nov still totals 499 kcal, 41.6 g protein, 55.5 g carbs, 11 g fat and 1.3 L water.

## What you will see

- **Dashboard** — remaining calories (food vs budget), meals the bot logged, and the day's exercise amount. Exercise is shown but never added back into remaining calories or macros.
- **Log** — food, drinks, saved meals (quiet manual add for rare corrections)
- **Charts** — deficit vs scale (Whoop burn − food → expected kg), plus weight/calorie 7dma
- **Recover** — imported recovery, sleep and workouts

**DB** in the header means the screens are reading the database.

## How the Grok Bot logs

1. You tell the bot what you ate (or drank, or weighed).
2. It `POST`s `/api/log` with a stable `id` per item.
3. Sending the same `id` again **updates** that row instead of duplicating.
4. The website shows the same database.

The **website** stays Private (Cursor sign-in in the browser).

`/api` sits behind that same host gate. `Authorization: Bearer` never reaches the app until the host lets the request through. Automated callers (Grok Bot, curl) must send **both** headers:

1. `x-cursor-app-token: $CURSOR_API_KEY` — a Cursor API key from the Cursor dashboard. This is what skips the “Open this app” page.
2. `Authorization: Bearer $LOG_API_TOKEN` — the app secret. This is what `/api` actually checks.

| Method | Path | What it does |
| --- | --- | --- |
| GET | `/api/log?date=2026-11-09` | Read one day (includes saved meals) |
| POST | `/api/log` | **Main bot call** — log or correct food, water, weight, exercise for one date |
| GET | `/api/openapi` | Machine-readable API description |
| GET/POST | `/api/sessions` | Read or upsert a strength/run session (`session_YYYY-MM-DD_NN`). Same auth as `/api/log`. Does not change food, water, weight or the 2,000 kcal budget. |
| GET/POST | `/api/run-scores` | Read or upsert scored runs by `strava_id`. Same auth as `/api/log`. The Runs tile displays posted values. It does not calculate the index. |
| GET/POST | `/api/ride-scores` | Read or upsert NordicTrack ride rows. Same auth as `/api/log`. Upsert by `strava_id`, or by `date` + `start_time` when `strava_id` is omitted. |
| GET | `/api/whoop/status` | WHOOP connection status. Same auth as `/api/log`. No tokens. |
| GET | `/api/whoop/daily` | Sync and read WHOOP days. Same auth as `/api/log`. |
| PATCH/DELETE | `/api/foods/:id` | Correct or remove one food |
| POST | `/api/water` `/api/weights` `/api/exercises` | Single-item writes if you prefer |

Test that the live OpenAPI spec is JSON, not the sign-in page:

```bash
curl -sS https://training-log.apps.grok.bot/api/openapi \
  -H "Authorization: Bearer $LOG_API_TOKEN" \
  -H "x-cursor-app-token: $CURSOR_API_KEY"
```

Log a meal, then correct it:

```bash
curl -X POST https://training-log.apps.grok.bot/api/log \
  -H 'content-type: application/json' \
  -H "Authorization: Bearer $LOG_API_TOKEN" \
  -H "x-cursor-app-token: $CURSOR_API_KEY" \
  -d '{
    "date": "2026-11-09",
    "foods": [{
      "id": "food_2026-11-09_yogurt",
      "time": "12:30",
      "item": "Greek yogurt",
      "kcal": 150,
      "protein_g": 20,
      "carbs_g": 8,
      "fat_g": 4
    }]
  }'

curl -X POST https://training-log.apps.grok.bot/api/log \
  -H 'content-type: application/json' \
  -H "Authorization: Bearer $LOG_API_TOKEN" \
  -H "x-cursor-app-token: $CURSOR_API_KEY" \
  -d '{
    "date": "2026-11-09",
    "foods": [{
      "id": "food_2026-11-09_yogurt",
      "time": "12:30",
      "item": "Greek yogurt",
      "kcal": 160,
      "protein_g": 20,
      "carbs_g": 8,
      "fat_g": 4
    }]
  }'
```

If `saved_meal` matches a saved meal (for example `chicken rice veg meal prep`), macros fill in when you omit them.

Locally, the API treats you as a simulated signed-in viewer, so curl works without either header. On the published private app, Bearer-only still hits the sign-in page; add the Cursor API key header.

## Where the data lives

| Path | What it is |
| --- | --- |
| `lib/data.ts` | What the website reads |
| `lib/store.ts` | Database reads and writes |
| `lib/apply-log.ts` | One-call bot ingest |
| `lib/db.ts` | Postgres or local PGlite |
| `migrations/` | Schema |
| `data/fitness.json` | One-time seed, only if the database is empty |
| `app/api/` | Authenticated bot/website API |

## Run scores

The Exercise tab **Runs** tile reads `GET /api/run-scores`. Fitness Coach posts the score. The website stores it and draws the table. It does not fetch Strava streams and it does not calculate the index.

Reference formula, for the caller only. Baseline is the fixed mean of the 10, 13 and 14 Nov runs, shown on the tile as **Baseline 100 · 10–14 Nov**:

```text
index = 0.3 disc + 0.3 eff + 0.3 dist + 0.1 elev
```

`index` is stored at 1 decimal place. The tile lists Melbourne dates from 1 Nov 2026 onward, newest first. Green means the index is above 100. Amber means below 100. ▲ or ▼ compares with the previous (older) run. The oldest row has no arrow.

Auth is the same pair of headers as `/api/log`.

POST one run, or an array of runs. The same `strava_id` updates that row.

```bash
curl -X POST https://training-log.apps.grok.bot/api/run-scores \
  -H 'content-type: application/json' \
  -H "Authorization: Bearer $LOG_API_TOKEN" \
  -H "x-cursor-app-token: $CURSOR_API_KEY" \
  -d '{
    "strava_id": "12345678901",
    "date": "2026-11-17",
    "start_time": "2026-11-17T06:12:00+11:00",
    "name": "Morning run",
    "distance_m": 2950,
    "elev_gain_m": 4,
    "elev_loss_m": 45,
    "avg_hr": 126,
    "p97_hr": 142,
    "pct_under_145": 100,
    "ef_gap": 0.974,
    "gap_pace_s": 494,
    "disc": 100,
    "eff": 100,
    "dist": 100,
    "elev": 121,
    "disc_pts": 30.0,
    "eff_pts": 30.0,
    "dist_pts": 30.0,
    "elev_pts": 12.1,
    "disc_max": 30,
    "eff_max": 30,
    "dist_max": 30,
    "elev_max": 10,
    "index": 102.1
  }'
```

An array uses the same object in each element. Numeric fields may be `null` or omitted. `strava_id` is a string. `date` is `YYYY-MM-DD` in Australia/Melbourne. `pct_under_145` is 0–100. `gap_pace_s` is grade-adjusted pace in seconds per km (60–3600 when set); the Runs tile shows GAP from this field only and does not derive it from `ef_gap`.

Optional posted points for the Runs tile: `disc_pts`, `eff_pts`, `dist_pts`, and `elev_pts` are each 0–100 when present. Optional caps `disc_max`, `eff_max`, `dist_max`, and `elev_max` are each 0–100 when present. Values outside those ranges are rejected. `*_pts` may exceed the matching `*_max`; the API stores them anyway. Rows without these fields still work; GET returns `null` for unset columns. The tile shows posted `*_pts` at one decimal; older rows without them still use `0.3 × disc`, `0.3 × eff`, `0.3 × dist`, and `0.1 × elev`.

`GET /api/run-scores` returns `{ "from": null, "runs": [ ... ] }` newest first. `GET /api/run-scores?from=2026-11-01` keeps rows on or after that date.

## Ride scores

The Exercise tab **Rides** tile reads `GET /api/ride-scores`. POST stores console and Strava fields; the site does not calculate the index.

Auth matches `/api/log` (`x-cursor-app-token` plus `Authorization: Bearer`).

Required: `date` (`YYYY-MM-DD` Melbourne). Optional `strava_id` (string, 1–32 chars). Without `strava_id`, `start_time` (ISO with offset) is required so the row can upsert on `date` + `start_time`.

Optional nullable numbers: `duration_s` (≥0), `distance_m`, `avg_watts`, `avg_rpm`, `resistance_avg`, `resistance_max`, `incline_avg`, `incline_max`, `calories`, `avg_hr`, `max_hr`, `p97_hr`, `pct_under_145` (0–100), `drift_bpm` (may be negative), `w_per_bpm`, `index`, `disc_pts`, `eff_pts`, `dur_pts` (points 0–100 when set). `name` is optional text.

`GET /api/ride-scores` returns `{ "from": null, "rides": [ ... ] }` newest first. `GET /api/ride-scores?from=2026-11-01` filters from that date.

## Strava runs

The Exercise tab can show runs from Strava. Until `STRAVA_CLIENT_ID`, `STRAVA_CLIENT_SECRET`, and a refresh token are set, that tile says **Strava not connected yet** and the rest of the dashboard is unchanged.

Keep the client secret and refresh token in the Cursor Apps dashboard secrets (the same place as `LOG_API_TOKEN`). Do not put them in a file or in chat. After the first successful connection, a rotated refresh token is saved in the database. Strava invalidates the previous one, so the saved copy is used first.

The easy path, once the client id and secret are saved and the app has been published again:

1. Sign in to the dashboard.
2. Open `https://training-log.apps.grok.bot/api/strava/connect`.
3. Approve Strava (scope `activity:read_all`, so private runs are included).
4. You land back on the Exercise tab. The refresh token stays on the server.

A manual path, if you would rather paste `STRAVA_REFRESH_TOKEN` yourself, is written up in the pull request that added this tile.

## WHOOP

The server owns the WHOOP OAuth tokens. Set `WHOOP_CLIENT_ID` and `WHOOP_CLIENT_SECRET` in the app secrets (the same place as `LOG_API_TOKEN`). Do not put them in a file or in chat.

1. Sign in to the dashboard.
2. Open `https://training-log.apps.grok.bot/api/whoop/connect`.
3. Approve WHOOP (scopes `offline`, `read:cycles`, `read:recovery`, `read:sleep`, `read:workout`, `read:profile`, `read:body_measurement`).
4. You land back on the dashboard with `?whoop=connected`. The refresh token stays on the server.

WHOOP rotates the refresh token on every refresh. The new token is saved in the same database transaction before it is used. If WHOOP rejects it with `invalid_grant`, `GET /api/whoop/status` reports `needs_reauth: true` and daily sync errors say `needs_reauth`.

| Method | Path | What it does |
| --- | --- | --- |
| GET | `/api/whoop/connect` | Browser redirect to WHOOP. 503 `{ "error": "WHOOP not configured" }` when the client id or secret is missing. |
| GET | `/api/whoop/callback` | WHOOP redirects here. Stores the tokens and redirects to `/?whoop=connected`. |
| GET | `/api/whoop/status` | Same auth as `/api/log`. `{ configured, connected, needs_reauth, scope, last_sync_at, token_expires_at }`. |
| GET | `/api/whoop/daily?date=YYYY-MM-DD` | Same auth as `/api/log`. Syncs that Melbourne day, then returns stored rows. `from` and `to` cover at most 31 days. `refresh=0` skips the sync. |

If WHOOP is down, daily still returns stored rows and `sync.ok` is false.

```json
{
  "connected": true,
  "sync": { "ok": true, "synced_at": "2026-12-06T00:00:00.000Z" },
  "days": [{
    "date": "2026-12-06",
    "cycle_id": "1939583520",
    "start": "2026-12-05T10:30:00.000Z",
    "end": "2026-12-06T10:30:00.000Z",
    "cycle_closed": true,
    "kcal": 2890,
    "strain": 12.4,
    "avg_hr": 70,
    "max_hr": 160,
    "recovery_pct": 64,
    "resting_hr": 55,
    "hrv_ms": 48.2,
    "spo2_pct": 96,
    "skin_temp_c": 33.4,
    "sleep": {
      "asleep_hours": 7.1,
      "in_bed_hours": 7.8,
      "performance_pct": 85,
      "efficiency_pct": 91,
      "consistency_pct": 70,
      "respiratory_rate": 15.2
    },
    "workouts": [{
      "id": "workout-1",
      "sport": "running",
      "start": "2026-12-06T07:00:00.000Z",
      "end": "2026-12-06T07:32:00.000Z",
      "minutes": 32,
      "strain": 8.1,
      "kcal": 310,
      "avg_hr": 140,
      "max_hr": 165
    }]
  }]
}
```

`kcal` is `kilojoule / 4.184`, rounded. `cycle_closed` is true when the cycle has an end and `score_state` is `SCORED`. `date` is the Australia/Melbourne waking date: the calendar date of the cycle start when that local time is before noon, otherwise the next date (an evening sleep onset belongs to the following morning). A workout's date is the Melbourne calendar date of its start. The server calls `https://api.prod.whoop.com/developer/v2/cycle`, `/developer/v2/recovery`, `/developer/v2/activity/sleep` and `/developer/v2/activity/workout`, following `nextToken`.

## Republish checklist

After each publish to the hosted platform:

1. Call authenticated `GET /api/health` on the live app URL (same headers as `/api/log`: `x-cursor-app-token` and `Authorization: Bearer`).
2. Confirm `db` is `connected`, and note `sha`, `url_source`, and `deployment` if anything looks wrong.
3. If `db` is not `connected` (for example `missing_url`), make a no-op commit and republish so the database binding is attached again.

## Not included yet

- Wiring the Grok Bot’s connection to the published URL + token (test one meal first)
- Editing the plan from the website (the plan file and `/api/sessions` are the log)
- Hosted backups beyond what the Cursor database provides

<!-- redeploy 2026-12-07b: re-attach production database binding -->
