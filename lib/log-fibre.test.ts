import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { GET, POST } from "../app/api/log/route";
import { buildDietDashboardView, sumDayFibreG } from "./data";
import type { FitnessSnapshot, FoodItem } from "./types";

process.env.FITNESS_PGLITE_MEMORY = "1";
delete process.env.DATABASE_URL;

const TOKEN = "fibre-log-test-token";
const DATE = "2026-03-01";

test("migration 018 adds nullable fibre_g columns", async () => {
  const sql = await readFile(new URL("../migrations/018_fibre_g.sql", import.meta.url), "utf8");
  assert.match(sql, /alter table foods add column if not exists fibre_g/i);
  assert.match(sql, /alter table saved_meals add column if not exists fibre_g/i);
  assert.doesNotMatch(sql, /drop /i);
});

test("POST /api/log rejects invalid fibre_g with 400 invalid_fibre_g", async () => {
  const previous = process.env.LOG_API_TOKEN;
  const vercel = process.env.VERCEL;
  process.env.LOG_API_TOKEN = TOKEN;
  process.env.VERCEL = "1";
  delete process.env.CURSOR_APP_ID;
  try {
    const negative = await POST(
      logRequest({
        date: DATE,
        foods: [
          {
            id: "food_2026-03-01_neg",
            time: "08:00",
            item: "Test fibre",
            kcal: 100,
            protein_g: 10,
            carbs_g: 10,
            fat_g: 2,
            fibre_g: -1,
          },
        ],
      }),
    );
    assert.equal(negative.status, 400);
    assert.deepEqual(await negative.json(), { error: "invalid_fibre_g" });

    const notNumber = await POST(
      logRequest({
        date: DATE,
        foods: [
          {
            id: "food_2026-03-01_bad",
            time: "08:00",
            item: "Test fibre",
            kcal: 100,
            protein_g: 10,
            carbs_g: 10,
            fat_g: 2,
            fibre_g: "lots",
          },
        ],
      }),
    );
    assert.equal(notNumber.status, 400);
    assert.deepEqual(await notNumber.json(), { error: "invalid_fibre_g" });
  } finally {
    restore("LOG_API_TOKEN", previous);
    restore("VERCEL", vercel);
  }
});

test("GET /api/log returns fibre_g on foods and daily total treats missing as zero", async () => {
  const previous = process.env.LOG_API_TOKEN;
  const vercel = process.env.VERCEL;
  process.env.LOG_API_TOKEN = TOKEN;
  process.env.VERCEL = "1";
  delete process.env.CURSOR_APP_ID;
  try {
    const withFibre = await POST(
      logRequest({
        date: DATE,
        foods: [
          {
            id: "food_2026-03-01_a",
            time: "08:00",
            item: "Oats",
            kcal: 200,
            protein_g: 8,
            carbs_g: 30,
            fat_g: 4,
            fibre_g: 5.5,
          },
          {
            id: "food_2026-03-01_b",
            time: "12:00",
            item: "Salad",
            kcal: 150,
            protein_g: 6,
            carbs_g: 12,
            fat_g: 8,
          },
        ],
      }),
    );
    assert.equal(withFibre.status, 201);

    const day = await GET(logGetRequest(DATE));
    assert.equal(day.status, 200);
    const body = (await day.json()) as { day: { foods: Array<{ id?: string; fibre_g?: number | null }> } };
    const foods = body.day.foods.filter((food) => !food.id?.startsWith("agg:"));
    const a = foods.find((food) => food.id === "food_2026-03-01_a");
    const b = foods.find((food) => food.id === "food_2026-03-01_b");
    assert.equal(a?.fibre_g, 5.5);
    assert.equal(b?.fibre_g, null);
    assert.equal(sumDayFibreG(foods as FoodItem[]), 5.5);

    const patch = await POST(
      logRequest({
        date: DATE,
        foods: [
          {
            id: "food_2026-03-01_b",
            time: "12:00",
            item: "Salad",
            kcal: 150,
            protein_g: 6,
            carbs_g: 12,
            fat_g: 8,
          },
        ],
      }),
    );
    assert.ok(patch.status === 200 || patch.status === 201);
    const snapshot = await GET(logGetRequest(DATE));
    const after = (await snapshot.json()) as { day: { foods: Array<{ id?: string; fibre_g?: number | null }> } };
    const salad = after.day.foods.find((food) => food.id === "food_2026-03-01_b");
    assert.equal(salad?.fibre_g, null);
  } finally {
    restore("LOG_API_TOKEN", previous);
    restore("VERCEL", vercel);
  }
});

test("buildDietDashboardView sums fibre_g for the selected day", () => {
  const snapshot = {
    goal_weight_kg: 80,
    start_weight_kg: 85,
    start_date: DATE,
    targets: {
      calories_kcal: 2000,
      water_l: 3,
      fasting: "",
      protein_g: 170,
      carbs_g: 185,
      fat_g: 65,
    },
    days: {
      [DATE]: {
        weight_kg: null,
        calories_kcal: 350,
        water_l: 0,
        drinks: null,
        notes: null,
        complete: false,
        whoop: null,
        foods: [
          {
            id: "food_2026-03-01_x",
            time: "08:00",
            item: "Beans",
            kcal: 200,
            protein_g: 10,
            carbs_g: 20,
            fat_g: 2,
            fibre_g: 7,
          },
          {
            id: "food_2026-03-01_y",
            time: "09:00",
            item: "Bread",
            kcal: 150,
            protein_g: 5,
            carbs_g: 25,
            fat_g: 3,
            fibre_g: null,
          },
        ],
        water_entries: [],
        exercise: [],
      },
    },
    saved_meals: {},
    whoop: { cycles: [], recovery: [], sleep: [], workouts: [], updated_at: "" },
  } satisfies FitnessSnapshot;

  const view = buildDietDashboardView(snapshot, DATE);
  assert.equal(view.today.fibre_g, 7);
  assert.equal(view.targets.fibre_g, 30);
});

function logRequest(body: Record<string, unknown>): Request {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    authorization: `Bearer ${TOKEN}`,
  };
  return new Request("http://localhost/api/log", { method: "POST", headers, body: JSON.stringify(body) });
}

function logGetRequest(date: string): Request {
  return new Request(`http://localhost/api/log?date=${encodeURIComponent(date)}`, {
    headers: { authorization: `Bearer ${TOKEN}` },
  });
}

function restore(name: string, value: string | undefined) {
  if (value == null) delete process.env[name];
  else process.env[name] = value;
}