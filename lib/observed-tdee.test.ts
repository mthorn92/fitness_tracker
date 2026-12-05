import assert from "node:assert/strict";
import test from "node:test";
import sampleData from "../data/fitness.json";
import type { DayLog, FitnessSnapshot } from "./types";
import {
  buildObservedTdeeModel,
  formatTdeeRange,
  formatWhoopBarLabel,
  isCompletedPastDay,
  TDEE_WINDOW_DAYS,
} from "./observed-tdee";

function exerciseKcalForSnapshot(data: FitnessSnapshot, date: string): number {
  const whoop = data.whoop.workouts
    .filter((workout) => workout.date === date)
    .reduce((sum, workout) => sum + workout.kcal, 0);
  const logged = (data.days[date]?.exercise ?? []).reduce((sum, item) => sum + item.kcal, 0);
  return whoop + logged;
}

const TODAY = "2026-11-16";

function day(
  date: string,
  kcal: number,
  weight: number,
  whoop: number,
  cycleClosed = true,
  exercise_kcal = 0,
) {
  return {
    date,
    kcal,
    weight_kg: weight,
    whoop_burn_kcal: whoop,
    cycle_closed: cycleClosed,
    complete: false,
    exercise_kcal,
  };
}

test("completed past days exclude the future and an open today", () => {
  assert.equal(isCompletedPastDay("2026-11-15", TODAY), true);
  assert.equal(isCompletedPastDay("2026-11-17", TODAY), false);
  assert.equal(isCompletedPastDay(TODAY, TODAY, { cycle_closed: false, complete: false }), false);
  assert.equal(isCompletedPastDay(TODAY, TODAY, { cycle_closed: true }), true);
  assert.equal(isCompletedPastDay(TODAY, TODAY, { complete: true }), true);
});

test("maintenance TDEE uses 21-day eaten mean and OLS weight slope", () => {
  const days = [];
  const startWeight = 80;
  for (let index = 0; index < TDEE_WINDOW_DAYS + 4; index += 1) {
    const date = `2026-10-${String(index + 1).padStart(2, "0")}`;
    const weight = startWeight - index * 0.02;
    days.push(day(date, 2000 + (index % 3) * 50, weight, 2500, true, 80 + index));
  }

  const model = buildObservedTdeeModel({
    days,
    today: "2026-10-25",
    budgetKcal: 2000,
  });

  assert.equal(model.budgetKcal, 2000);
  assert.ok(model.latest);
  assert.ok(model.latest.tdee > 2000);
  assert.ok(model.latest.workoutKcal >= 0);
  assert.equal(model.latest.baseKcal + model.latest.workoutKcal, model.latest.tdeeRounded);
  assert.equal(model.points.length, TDEE_WINDOW_DAYS);
  assert.ok(model.points.some((point) => point.maintenance != null));
  assert.ok(
    model.points.some(
      (point) => point.maintenance != null && point.maintenanceSe != null && point.maintenanceSe > 0,
    ),
  );
  const latest = model.latest!;
  const lastPoint = model.points.at(-1)!;
  assert.ok(lastPoint.maintenanceSe != null && lastPoint.maintenance != null);
  assert.ok(Math.abs(latest.tdeeSdLow - (latest.tdee - lastPoint.maintenanceSe)) < 1e-6);
  assert.ok(Math.abs(latest.tdeeSdHigh - (latest.tdee + lastPoint.maintenanceSe)) < 1e-6);
  assert.ok(latest.tdeeSdLow > latest.tdeeLow);
  assert.ok(latest.tdeeSdHigh < latest.tdeeHigh);
  assert.match(formatTdeeRange(latest.tdeeSdLow, latest.tdeeSdHigh), /^\d[\d,]*–\d[\d,]*$/);
});

test("formatters round for display", () => {
  assert.equal(formatTdeeRange(2576.2, 2968.7), "2,580–2,970");
  assert.equal(formatWhoopBarLabel(2240.8), "WHOOP says 2,240");
});

test("seed snapshot still exposes WHOOP daily points on the chart window", () => {
  const days = Object.entries(sampleData.days)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, log]) => {
      const day = log as DayLog;
      return {
        date,
        kcal: day.foods?.reduce((sum, food) => sum + food.kcal, 0) ?? null,
        weight_kg: day.weight_kg ?? null,
        whoop_burn_kcal: day.whoop_burn_kcal ?? null,
        cycle_closed: day.cycle_closed ?? null,
        complete: day.complete ?? false,
        exercise_kcal: exerciseKcalForSnapshot(sampleData as FitnessSnapshot, date),
      };
    });

  const model = buildObservedTdeeModel({
    days,
    today: "2026-11-16",
    budgetKcal: 2000,
  });

  assert.ok(model.points.length > 0);
  assert.equal(model.budgetKcal, 2000);
});