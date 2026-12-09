import { json, requireLogAccess } from "@/lib/auth";

export async function GET(request: Request) {
  const access = await requireLogAccess(request);
  if (access instanceof Response) return access;

  return json({
    openapi: "3.1.0",
    info: {
      title: "Training log",
        version: "1.7.0",
      description:
        "Personal food, water, weight, exercise, WHOOP and saved-meal log. The Grok Bot writes here; the website only displays it. Always send a stable id so a correction updates the same row. Saved meals upsert by name. Optional flat day fields whoop_burn_kcal, cycle_closed, strain, recovery_pct are additive aliases. Strength and run sessions are a separate additive API at /api/sessions and do not change /api/log or the food budget.",
    },
    security: [{ cursorAppToken: [], bearerAuth: [] }],
    components: {
      securitySchemes: {
        cursorAppToken: {
          type: "apiKey",
          in: "header",
          name: "x-cursor-app-token",
          description:
            "Cursor API key. Required on the live private app so the host does not return the sign-in page.",
        },
        bearerAuth: {
          type: "http",
          scheme: "bearer",
          description: "LOG_API_TOKEN. What /api routes check after the host lets the request through.",
        },
      },
      schemas: {
        Food: {
          type: "object",
          required: ["id", "time", "item"],
          properties: {
            id: { type: "string", example: "food_2026-11-09_yogurt" },
            time: { type: "string", example: "08:15" },
            item: { type: "string", example: "Greek yogurt" },
            meal: {
              type: "string",
              description: "Meal bucket shown in the day UI (e.g. Breakfast, Lunch, Dinner, Snacks, Dessert)",
              example: "Breakfast",
            },
            kcal: { type: "number", example: 150 },
            protein_g: { type: "number", example: 20 },
            carbs_g: { type: "number", example: 8 },
            fat_g: { type: "number", example: 4 },
            fibre_g: {
              type: ["number", "null"],
              minimum: 0,
              description: "Optional grams of fibre when recorded. Omitted on write leaves existing rows unchanged.",
              example: 3.5,
            },
            saved_meal: {
              type: "string",
              description: "Optional saved-meal name; macros fill in when omitted",
              example: "chicken rice veg meal prep",
            },
            planned: {
              type: "boolean",
              description:
                "Optional. True when the line is planned rather than eaten. Omitted means false. A date after today in Australia/Melbourne is also treated as planned.",
              default: false,
              example: false,
            },
          },
        },
        Water: {
          type: "object",
          required: ["id", "time", "item", "litres"],
          properties: {
            id: { type: "string" },
            time: { type: "string", example: "09:00" },
            item: { type: "string", example: "Water" },
            litres: { type: "number", example: 0.5 },
            estimated: { type: "boolean" },
          },
        },
        Exercise: {
          type: "object",
          required: ["id", "item"],
          properties: {
            id: { type: "string", example: "ex_2026-11-09_run" },
            item: { type: "string", example: "Easy run" },
            time: { type: "string", example: "17:30" },
            duration_min: { type: "number", example: 35 },
            kcal: { type: "number", example: 320 },
            strain: { type: "number", example: 8.4 },
            avg_hr: { type: "number", example: 142 },
            source: { type: "string", example: "whoop" },
            whoop_id: { type: "string" },
          },
        },
        SavedMeal: {
          type: "object",
          required: ["name", "kcal"],
          properties: {
            name: { type: "string", example: "chicken rice veg meal prep" },
            kcal: { type: "number", example: 380 },
            protein_g: { type: "number", example: 38 },
            carbs_g: { type: "number", example: 41 },
            fat_g: { type: "number", example: 6 },
            fibre_g: {
              type: ["number", "null"],
              minimum: 0,
              description: "Optional grams of fibre per serve.",
              example: 8,
            },
            serve: { type: "string", example: "1 of 8" },
            recipe: { type: "string" },
          },
        },
        DayWhoop: {
          type: "object",
          required: [
            "recovery_score",
            "hrv_rmssd_milli",
            "resting_heart_rate",
            "sleep_hours",
            "strain",
            "kcal",
          ],
          properties: {
            cycle_id: { type: "number" },
            recovery_score: { type: "number", description: "Recovery %", example: 37 },
            hrv_rmssd_milli: { type: "number", description: "HRV", example: 57.2 },
            resting_heart_rate: { type: "number", example: 66 },
            sleep_hours: { type: "number", example: 7.7 },
            strain: { type: "number", example: 0.86 },
            kcal: { type: "number", description: "Burn kcal", example: 1372 },
            step_count: { type: "number" },
          },
        },
        LogPostBody: {
          type: "object",
          required: ["date"],
          properties: {
            date: { type: "string", example: "2026-11-09" },
            complete: {
              type: "boolean",
              description: "Day-level complete flag",
              example: true,
            },
            cycle_closed: {
              type: "boolean",
              description: "Optional: WHOOP cycle closed for this waking date (deficit charts)",
              example: true,
            },
            whoop_burn_kcal: {
              type: "number",
              description: "Optional flat alias for day WHOOP burn kcal (writes day_whoop.kcal)",
              example: 2219,
            },
            strain: {
              type: "number",
              description: "Optional flat day-level WHOOP strain (writes day_whoop.strain)",
              example: 12.4,
            },
            recovery_pct: {
              type: "number",
              description: "Optional flat recovery % (writes day_whoop.recovery_score)",
              example: 64,
            },
            notes: { type: "string", nullable: true },
            weight_kg: { type: "number" },
            foods: { type: "array", items: { $ref: "#/components/schemas/Food" } },
            water: { type: "array", items: { $ref: "#/components/schemas/Water" } },
            exercises: { type: "array", items: { $ref: "#/components/schemas/Exercise" } },
            saved_meals: {
              type: "array",
              description: "Upserted by name",
              items: { $ref: "#/components/schemas/SavedMeal" },
            },
            whoop: { $ref: "#/components/schemas/DayWhoop" },
            delete: {
              type: "object",
              properties: {
                foods: { type: "array", items: { type: "string" } },
                water: { type: "array", items: { type: "string" } },
                exercises: { type: "array", items: { type: "string" } },
              },
            },
          },
        },
        SessionSet: {
          type: "object",
          required: ["exercise_key", "set", "done"],
          properties: {
            exercise_key: { type: "string", example: "bench_press" },
            set: { type: "integer", minimum: 1, example: 1 },
            reps: { type: "number", nullable: true, example: 7 },
            load_kg: { type: "number", nullable: true, example: 50 },
            band: { type: "string", nullable: true, example: "2 red" },
            hold_s: { type: "number", nullable: true, example: 5 },
            done: { type: "boolean", example: true },
          },
        },
        Session: {
          type: "object",
          required: ["date", "completed"],
          properties: {
            id: {
              type: "string",
              description: "Stable id session_YYYY-MM-DD_NN. Omitted on create; sending it again updates that row.",
              example: "session_2026-11-16_01",
            },
            date: { type: "string", example: "2026-11-16" },
            plan_id: { type: "string", nullable: true, example: "plan_2026-11-16" },
            plan_day: {
              type: "string",
              nullable: true,
              enum: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"],
              example: "mon",
            },
            completed: { type: "boolean", example: true },
            rpe: { type: "number", nullable: true, minimum: 1, maximum: 10, example: 7 },
            feedback: { type: "string", nullable: true },
            sets: { type: "array", items: { $ref: "#/components/schemas/SessionSet" } },
            duration_min: { type: "number", nullable: true, description: "Run duration in minutes", example: 28 },
            avg_hr: { type: "number", nullable: true, description: "Average heart rate for a run", example: 138 },
            day_slot: {
              type: "string",
              nullable: true,
              enum: ["a", "b", "c", "d"],
              description: "Optional A–D day for a flexible plan. Additive.",
            },
          },
        },
        WorkoutActivity: {
          type: "object",
          required: [
            "strava_id",
            "start_time",
            "type",
            "sport_type",
            "name",
            "distance_m",
            "moving_time_s",
            "elapsed_time_s",
          ],
          properties: {
            strava_id: { type: "integer", minimum: 1, example: 12345678901 },
            start_time: {
              type: "string",
              description: "ISO-8601 with a timezone offset, for example 2026-11-12T06:30:00+11:00",
              example: "2026-11-12T06:30:00+11:00",
            },
            type: { type: "string", example: "Run" },
            sport_type: { type: "string", example: "Run" },
            name: { type: "string", example: "Easy run" },
            distance_m: { type: "number", minimum: 0, example: 6100 },
            moving_time_s: { type: "integer", minimum: 0, example: 1920 },
            elapsed_time_s: { type: "integer", minimum: 0, example: 2000 },
            avg_hr: { type: "number", nullable: true, example: 151 },
            max_hr: { type: "number", nullable: true, example: 168 },
            kcal: { type: "number", nullable: true, example: 310 },
            elevation_m: { type: "number", nullable: true, example: 42 },
          },
        },
        RunScore: {
          type: "object",
          required: ["strava_id", "date"],
          description:
            "One scored run. Numeric fields are nullable. index is stored at 1 decimal place. The site displays the posted index and does not recompute it. Reference formula, applied by the caller against the fixed baseline mean of the 10, 13 and 14 Nov runs: index = 0.3 disc + 0.3 eff + 0.3 dist + 0.1 elev.",
          properties: {
            strava_id: { type: "string", minLength: 1, maxLength: 32, example: "12345678901" },
            date: {
              type: "string",
              description: "YYYY-MM-DD in Australia/Melbourne",
              example: "2026-11-17",
            },
            start_time: {
              type: "string",
              nullable: true,
              description: "ISO-8601 with a timezone offset",
              example: "2026-11-17T06:12:00+11:00",
            },
            name: { type: "string", nullable: true, example: "Morning run" },
            distance_m: { type: "number", nullable: true, example: 2950 },
            elev_gain_m: { type: "number", nullable: true, example: 4 },
            elev_loss_m: { type: "number", nullable: true, example: 45 },
            avg_hr: { type: "number", nullable: true, example: 126 },
            p97_hr: { type: "number", nullable: true, example: 142 },
            pct_under_145: {
              type: "number",
              nullable: true,
              description: "Percent of moving time at or under 145 bpm, 0–100",
              example: 100,
            },
            ef_gap: { type: "number", nullable: true, example: 0.974 },
            gap_pace_s: {
              type: "number",
              nullable: true,
              description: "Grade-adjusted pace in seconds per km (60–3600 when set)",
              example: 494,
            },
            disc: { type: "number", nullable: true, example: 100 },
            eff: { type: "number", nullable: true, example: 100 },
            dist: { type: "number", nullable: true, example: 100 },
            elev: { type: "number", nullable: true, example: 121 },
            disc_pts: {
              type: "number",
              nullable: true,
              description: "Weighted discipline points for the Runs tile (0–100 when set)",
              example: 30.0,
            },
            eff_pts: {
              type: "number",
              nullable: true,
              description: "Weighted efficiency points (0–100 when set)",
              example: 30.0,
            },
            dist_pts: {
              type: "number",
              nullable: true,
              description: "Weighted distance points (0–100 when set)",
              example: 30.0,
            },
            elev_pts: {
              type: "number",
              nullable: true,
              description: "Weighted elevation points (0–100 when set)",
              example: 12.1,
            },
            disc_max: {
              type: "number",
              nullable: true,
              description: "Max discipline points for this scoring scale (0–100 when set)",
              example: 30,
            },
            eff_max: {
              type: "number",
              nullable: true,
              description: "Max efficiency points (0–100 when set)",
              example: 30,
            },
            dist_max: {
              type: "number",
              nullable: true,
              description: "Max distance points (0–100 when set)",
              example: 30,
            },
            elev_max: {
              type: "number",
              nullable: true,
              description: "Max elevation points (0–100 when set)",
              example: 10,
            },
            index: { type: "number", nullable: true, example: 102.1 },
          },
        },
        RideScore: {
          type: "object",
          required: ["date"],
          description:
            "One scored NordicTrack ride. Upsert by strava_id when set; otherwise by date plus start_time (start_time required when strava_id is omitted). Numeric fields are nullable. index is stored at 1 decimal place.",
          properties: {
            strava_id: { type: "string", nullable: true, minLength: 1, maxLength: 32, example: "98765432101" },
            date: {
              type: "string",
              description: "YYYY-MM-DD in Australia/Melbourne",
              example: "2026-11-22",
            },
            start_time: {
              type: "string",
              nullable: true,
              description: "ISO-8601 with a timezone offset; required when strava_id is omitted",
              example: "2026-11-22T07:15:00+11:00",
            },
            name: { type: "string", nullable: true, example: "Indoor ride" },
            duration_s: { type: "number", nullable: true, minimum: 0, example: 2400 },
            distance_m: { type: "number", nullable: true, example: 18500 },
            avg_watts: { type: "number", nullable: true, example: 142 },
            avg_rpm: { type: "number", nullable: true, example: 78 },
            resistance_avg: { type: "number", nullable: true, example: 14 },
            resistance_max: { type: "number", nullable: true, example: 16 },
            incline_avg: { type: "number", nullable: true, example: 2.1 },
            incline_max: { type: "number", nullable: true, example: 3.0 },
            calories: { type: "number", nullable: true, example: 420 },
            avg_hr: { type: "number", nullable: true, example: 128 },
            max_hr: { type: "number", nullable: true, example: 151 },
            p97_hr: { type: "number", nullable: true, example: 145 },
            pct_under_145: {
              type: "number",
              nullable: true,
              description: "Percent of time at or under 145 bpm, 0–100",
              example: 100,
            },
            drift_bpm: {
              type: "number",
              nullable: true,
              description: "HR drift in bpm; may be negative",
              example: 4.8,
            },
            w_per_bpm: { type: "number", nullable: true, example: 1.11 },
            index: { type: "number", nullable: true, example: 101.2 },
            disc_pts: { type: "number", nullable: true, minimum: 0, maximum: 100, example: 30.0 },
            eff_pts: { type: "number", nullable: true, minimum: 0, maximum: 100, example: 30.0 },
            dur_pts: { type: "number", nullable: true, minimum: 0, maximum: 100, example: 25.0 },
          },
        },
      },
    },
    paths: {
      "/api/log": {
        get: {
          summary: "Read a day (or the full snapshot if date is omitted)",
          parameters: [
            {
              name: "date",
              in: "query",
              schema: { type: "string", example: "2026-11-09" },
            },
          ],
        },
        post: {
          summary: "Log or correct entries for one date in a single call",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/LogPostBody" },
                example: {
                  date: "2026-11-09",
                  complete: true,
                  foods: [
                    {
                      id: "food_2026-11-09_yogurt",
                      time: "08:15",
                      item: "Greek yogurt",
                      meal: "Breakfast",
                      kcal: 150,
                      protein_g: 20,
                      carbs_g: 8,
                      fat_g: 4,
                    },
                  ],
                  exercises: [
                    {
                      id: "ex_2026-11-09_run",
                      item: "Easy run",
                      time: "17:30",
                      duration_min: 35,
                      kcal: 320,
                      strain: 8.4,
                      avg_hr: 142,
                      source: "whoop",
                    },
                  ],
                  saved_meals: [
                    {
                      name: "chicken rice veg meal prep",
                      kcal: 380,
                      protein_g: 38,
                      carbs_g: 41,
                      fat_g: 6,
                      serve: "1 of 8",
                      recipe: "1200 g raw chicken breast, 300 g dry basmati, veg",
                    },
                  ],
                  whoop: {
                    recovery_score: 37,
                    hrv_rmssd_milli: 57.2,
                    resting_heart_rate: 66,
                    sleep_hours: 7.7,
                    strain: 0.86,
                    kcal: 1372,
                  },
                },
              },
            },
          },
        },
      },
      "/api/sessions": {
        get: {
          summary: "Read logged training sessions",
          parameters: [
            {
              name: "date",
              in: "query",
              schema: { type: "string", example: "2026-11-16" },
              description: "One day. Do not combine with from/to.",
            },
            {
              name: "from",
              in: "query",
              schema: { type: "string", example: "2026-11-16" },
              description: "Range start (inclusive). Requires to.",
            },
            {
              name: "to",
              in: "query",
              schema: { type: "string", example: "2026-11-22" },
              description: "Range end (inclusive). Requires from.",
            },
          ],
        },
        post: {
          summary: "Create or update one training session by id",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/Session" },
                example: {
                  id: "session_2026-11-16_01",
                  date: "2026-11-16",
                  plan_id: "plan_2026-11-16",
                  plan_day: "mon",
                  completed: true,
                  rpe: 7,
                  feedback: "Stopped with reps in reserve.",
                  sets: [
                    {
                      exercise_key: "bench_press",
                      set: 1,
                      reps: 7,
                      load_kg: 50,
                      band: null,
                      hold_s: null,
                      done: true,
                    },
                  ],
                },
              },
            },
          },
        },
      },
      "/api/plan": {
        get: {
          summary: "Read the active training plan",
          description:
            "Same auth as /api/log. Returns active_plan_id, plan_ids, and plan. A stored plan replaces the repo JSON with the same id.",
        },
        post: {
          summary: "Upsert a training plan by id",
          description:
            "Same auth as /api/log. Body is the plan JSON (id plan_YYYY-MM-DD) plus optional active: true. Stored plans take precedence over repo JSON.",
        },
      },
      "/api/workouts": {
        get: {
          summary: "Read ingested workouts",
          description:
            "Same auth as /api/log. from and to are inclusive YYYY-MM-DD local dates, or omit both to read every activity. Returns {from, to, last_synced_at, activities}.",
          parameters: [
            { name: "from", in: "query", schema: { type: "string", example: "2026-11-07" } },
            { name: "to", in: "query", schema: { type: "string", example: "2026-11-13" } },
          ],
        },
        post: {
          summary: "Upsert workouts by strava_id",
          description:
            "Same auth as /api/log. Body is a JSON array of activities. Idempotent: the same strava_id updates the existing row. A repeated id in one batch keeps the last copy. Does not call Strava.",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "array",
                  items: { $ref: "#/components/schemas/WorkoutActivity" },
                },
              },
            },
          },
        },
      },
      "/api/run-scores": {
        get: {
          summary: "Read posted run scores",
          description:
            "Same auth as /api/log. Returns {from, runs} newest first. Optional from is an inclusive YYYY-MM-DD Melbourne date. Omit it to read every posted row. Does not compute the index.",
          parameters: [
            { name: "from", in: "query", schema: { type: "string", example: "2026-11-01" } },
          ],
        },
        post: {
          summary: "Upsert run scores by strava_id",
          description:
            "Same auth as /api/log. Body is one run object or an array of them. Idempotent: the same strava_id updates the existing row. A repeated id in one batch keeps the last copy. index is rounded to 1 decimal place. The site does not calculate the index.",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  oneOf: [
                    { $ref: "#/components/schemas/RunScore" },
                    { type: "array", items: { $ref: "#/components/schemas/RunScore" } },
                  ],
                },
                example: {
                  strava_id: "12345678901",
                  date: "2026-11-17",
                  start_time: "2026-11-17T06:12:00+11:00",
                  name: "Morning run",
                  distance_m: 2950,
                  elev_gain_m: 4,
                  elev_loss_m: 45,
                  avg_hr: 126,
                  p97_hr: 142,
                  pct_under_145: 100,
                  ef_gap: 0.974,
                  gap_pace_s: 494,
                  disc: 100,
                  eff: 100,
                  dist: 100,
                  elev: 121,
                  index: 102.1,
                },
              },
            },
          },
        },
      },
      "/api/ride-scores": {
        get: {
          summary: "Read posted ride scores",
          description:
            "Same auth as /api/log. Returns {from, rides} newest first. Optional from is an inclusive YYYY-MM-DD Melbourne date. Omit it to read every posted row.",
          parameters: [
            { name: "from", in: "query", schema: { type: "string", example: "2026-11-01" } },
          ],
        },
        post: {
          summary: "Upsert ride scores by strava_id or date+start_time",
          description:
            "Same auth as /api/log. Body is one ride object or an array. Upserts by strava_id when set; otherwise by date plus start_time (start_time required without strava_id). A repeated key in one batch keeps the last copy. index is rounded to 1 decimal place.",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  oneOf: [
                    { $ref: "#/components/schemas/RideScore" },
                    { type: "array", items: { $ref: "#/components/schemas/RideScore" } },
                  ],
                },
                example: {
                  strava_id: "98765432101",
                  date: "2026-11-22",
                  start_time: "2026-11-22T07:15:00+11:00",
                  name: "NordicTrack ride",
                  duration_s: 2400,
                  distance_m: 18500,
                  avg_watts: 142,
                  avg_rpm: 78,
                  resistance_avg: 14,
                  resistance_max: 16,
                  incline_avg: 2.1,
                  incline_max: 3,
                  calories: 420,
                  avg_hr: 128,
                  p97_hr: 145,
                  pct_under_145: 100,
                  drift_bpm: 4.8,
                  w_per_bpm: 1.11,
                },
              },
            },
          },
        },
      },
      "/api/strava/connect": {
        get: {
          summary: "Start a one-time Strava connection",
          description:
            "Same auth as /api/log. Redirects a signed-in browser to Strava. Requires STRAVA_CLIENT_ID and STRAVA_CLIENT_SECRET. Does not return tokens.",
        },
      },
      "/api/strava/callback": {
        get: {
          summary: "Finish the one-time Strava connection",
          description:
            "Strava redirects here with a code. The server exchanges it and stores the refresh token. The response never includes the code or the token.",
        },
      },
      "/api/whoop/connect": {
        get: {
          summary: "Start a one-time WHOOP connection",
          description:
            "Same auth as /api/log. Redirects a signed-in browser to WHOOP. Requires WHOOP_CLIENT_ID and WHOOP_CLIENT_SECRET. Returns 503 { error: \"WHOOP not configured\" } when those are missing. Does not return tokens.",
        },
      },
      "/api/whoop/callback": {
        get: {
          summary: "Finish the one-time WHOOP connection",
          description:
            "WHOOP redirects here with a code. The server exchanges it and stores the rotated refresh token, then redirects to /?whoop=connected. The response never includes the code or the token.",
        },
      },
      "/api/whoop/status": {
        get: {
          summary: "WHOOP connection status",
          description:
            "Same auth as /api/log. Returns configured, connected, needs_reauth, scope, last_sync_at and token_expires_at. No tokens or secrets. 503 when WHOOP is not configured.",
        },
      },
      "/api/whoop/daily": {
        get: {
          summary: "WHOOP days for a date or range",
          description:
            "Same auth as /api/log. Query date=YYYY-MM-DD, or from and to (at most 31 days). Syncs that range from WHOOP, refreshing the access token when it expires within 5 minutes, then returns stored rows. refresh=0 skips the sync. refresh=auto syncs only when any requested day was last synced more than 15 minutes ago (otherwise returns stored rows). Omit refresh or use any other value to always sync. If WHOOP fails, stored rows are still returned and sync.ok is false. kcal is kilojoule / 4.184, rounded. cycle_closed is true when the cycle has an end and score_state is SCORED. date is the Australia/Melbourne waking date.",
          parameters: [
            { name: "date", in: "query", schema: { type: "string", example: "2026-12-06" } },
            { name: "from", in: "query", schema: { type: "string" } },
            { name: "to", in: "query", schema: { type: "string" } },
            { name: "refresh", in: "query", schema: { type: "string", example: "0" } },
          ],
        },
      },
    },
  });
}
