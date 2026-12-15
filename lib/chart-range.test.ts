import assert from "node:assert/strict";
import test from "node:test";
import { shiftIsoDate } from "./format";
import {
  addCalendarMonths,
  averageLineValue,
  buildDietChartModel,
  isOpenToday,
  chartPeriodStartDate,
  chartPeriodWindow,
  chartRangeStart,
  chartTickStep,
  chartWindowIndices,
  chartXEdgeInsetPx,
  chartXEdgePaddingPx,
  formatChartTickLabel,
  formatDayMonLabel,
  formatKcalPerDay,
  formatFibrePerDay,
  formatProteinPerDay,
  formatWaterPerDay,
  loggedFibre,
  formatWeekStartLabel,
  meanOfLogged,
  normalizeChartRange,
  parseChartRange,
  sumOfLogged,
  weekStartMonday,
  type RangeDay,
} from "./chart-range";

const targets = { calories_kcal: 2000, protein_g: 170, water_l: 3 };

function day(partial: Partial<RangeDay> & { date: string }): RangeDay {
  return {
    label: partial.date,
    weight_kg: null,
    kcal: null,
    protein_g: 0,
    water_l: 0,
    whoop_burn_kcal: null,
    deficit_kcal: null,
    cumulative_deficit_kcal: null,
    ...partial,
  };
}

test("an unknown range falls back to 4W and old stored values map onto the new frames", () => {
  assert.equal(parseChartRange(undefined), "4w");
  assert.equal(parseChartRange(""), "4w");
  assert.equal(parseChartRange("nope"), "4w");
  assert.equal(parseChartRange(["all", "2w"]), "all");
  assert.equal(normalizeChartRange("14d"), "4w");
  assert.equal(normalizeChartRange("1m"), "4w");
  assert.equal(normalizeChartRange("6m"), "3m");
  assert.equal(normalizeChartRange("all"), "all");
  assert.equal(normalizeChartRange("2w"), "2w");
  assert.equal(parseChartRange("6m"), "3m");
  assert.equal(parseChartRange("1m"), "4w");
  assert.equal(parseChartRange("4w"), "4w");
});

test("chart data loads the full log and the client cuts the frame", () => {
  assert.equal(chartRangeStart("4w", "2026-11-13"), null);
  assert.equal(chartRangeStart("all", "2026-11-13"), null);
  assert.equal(addCalendarMonths("2026-01-31", -1), "2025-12-31");
});

test("each period is a window ending on the last day", () => {
  assert.deepEqual(chartPeriodWindow(0, "2w"), { start: 0, end: -1 });
  assert.deepEqual(chartPeriodWindow(10, "4w"), { start: 0, end: 9 });
  assert.deepEqual(chartPeriodWindow(100, "2w"), { start: 86, end: 99 });
  assert.equal(chartPeriodWindow(100, "2w").end - chartPeriodWindow(100, "2w").start + 1, 14);
  assert.deepEqual(chartPeriodWindow(100, "4w"), { start: 72, end: 99 });
  assert.equal(chartPeriodWindow(100, "4w").end - chartPeriodWindow(100, "4w").start + 1, 28);
  assert.deepEqual(chartPeriodWindow(100, "3m"), { start: 9, end: 99 });
  assert.equal(chartPeriodWindow(100, "3m").end - chartPeriodWindow(100, "3m").start + 1, 91);
  assert.deepEqual(chartPeriodWindow(100, "all"), { start: 0, end: 99 });
  assert.equal(chartPeriodStartDate("2026-11-30", "2w"), "2026-11-17");
  assert.equal(chartPeriodStartDate("2026-11-30", "4w"), shiftIsoDate("2026-11-30", -27));
  assert.equal(chartPeriodStartDate("2026-11-30", "3m"), shiftIsoDate("2026-11-30", -90));
  assert.equal(chartPeriodStartDate("2026-11-30", "all"), null);
});

test("tick steps count back from the last day and All stays near six labels", () => {
  assert.equal(chartTickStep("2w", 14), 4);
  assert.equal(chartTickStep("4w", 28), 7);
  assert.equal(chartTickStep("3m", 91), 14);
  assert.equal(chartTickStep("all", 28), 14);
  assert.equal(chartTickStep("all", 91), 28);
  const longStep = chartTickStep("all", 400);
  const longLabels = Math.floor((400 - 1) / longStep) + 1;
  assert.ok(longLabels <= 6);
  assert.equal(formatChartTickLabel(13, 14, 4, "17 Nov"), "17 Nov");
  assert.equal(formatChartTickLabel(12, 14, 4, "16 Nov"), "");
  assert.equal(formatChartTickLabel(9, 14, 4, "13 Nov"), "13 Nov");
  assert.equal(formatChartTickLabel(1, 14, 4, "5 Nov"), "5 Nov");
  assert.equal(formatDayMonLabel("2026-11-17"), "17 Nov");
});

test("All off keeps daily bars across the full log", () => {
  const model = buildDietChartModel({
    days: [
      day({ date: "2026-10-30", kcal: 9000, protein_g: 10, water_l: 9 }),
      day({ date: "2026-10-31", kcal: 1000, protein_g: 100, water_l: 2 }),
      day({ date: "2026-11-13", kcal: 2000, protein_g: 150, water_l: 3 }),
    ],
    weightRolling7: [1, 2, 3],
    range: "4w",
    targets,
    goalWeightKg: 95,
  });

  assert.equal(model.weekly, false);
  assert.equal(model.condensed, false);
  assert.deepEqual(model.labels, ["2026-10-30", "2026-10-31", "2026-11-13"]);
  assert.deepEqual(model.kcal, [9000, 1000, 2000]);
  assert.equal(model.targets.calories_kcal, 2000);
  assert.equal(model.targets.protein_g, 170);
  assert.equal(model.targets.water_l, 3);
  assert.equal(model.goalWeightKg, 95);
  assert.equal(model.averages.kcalPerDay, 4000);
  assert.equal(model.averages.kcalLine, 4000);
  assert.deepEqual(model.weightAvg7, [1, 2, 3]);
});

test("All on keeps daily points (no weekly buckets) and condenses the tile", () => {
  const model = buildDietChartModel({
    days: [
      day({
        date: "2026-11-08",
        weight_kg: 70,
        kcal: 500,
        protein_g: 40,
        water_l: 1,
        whoop_burn_kcal: 1800,
      }),
      day({
        date: "2026-11-09",
        weight_kg: 80,
        kcal: 1000,
        protein_g: 100,
        water_l: 2,
        whoop_burn_kcal: 2000,
      }),
      day({
        date: "2026-11-10",
        weight_kg: null,
        kcal: null,
        protein_g: 999,
        water_l: 0,
        whoop_burn_kcal: null,
      }),
      day({
        date: "2026-11-11",
        weight_kg: 100,
        kcal: 2000,
        protein_g: 0,
        water_l: 3,
        whoop_burn_kcal: 1000,
      }),
    ],
    weightRolling7: [90, 90, 91, 92],
    range: "all",
    targets,
    goalWeightKg: 95,
  });

  assert.equal(weekStartMonday("2026-11-08"), "2026-11-02");
  assert.equal(weekStartMonday("2026-11-09"), "2026-11-09");
  assert.equal(formatWeekStartLabel("2026-11-09"), "9 Nov");
  assert.equal(model.weekly, false);
  assert.equal(model.condensed, false);
  assert.deepEqual(model.labels, ["2026-11-08", "2026-11-09", "2026-11-10", "2026-11-11"]);
  assert.deepEqual(model.kcal, [500, 1000, null, 2000]);
  assert.deepEqual(model.proteinG, [40, 100, null, 0]);
  assert.deepEqual(model.weightAvg7, [90, 90, 91, 92]);
  assert.equal(model.targets.calories_kcal, 2000);
});

test("period averages skip days without logged data and stay per day", () => {
  const model = buildDietChartModel({
    days: [
      day({ date: "2026-11-09", kcal: 2000, protein_g: 100, water_l: 2 }),
      day({ date: "2026-11-10", kcal: 2000, protein_g: 100, water_l: 2 }),
      day({ date: "2026-11-11", kcal: 2000, protein_g: 100, water_l: 2 }),
      day({ date: "2026-11-16", kcal: 1000, protein_g: 50, water_l: 1 }),
      day({ date: "2026-11-17", kcal: 1000, protein_g: 50, water_l: 1 }),
      day({ date: "2026-11-18", kcal: 1000, protein_g: 50, water_l: 1 }),
      day({ date: "2026-11-19", kcal: 1000, protein_g: 50, water_l: 1 }),
      day({ date: "2026-11-20", kcal: 1000, protein_g: 50, water_l: 1 }),
      day({ date: "2026-11-21", kcal: 1000, protein_g: 50, water_l: 1 }),
      day({ date: "2026-11-22", kcal: 1000, protein_g: 50, water_l: 1 }),
      day({ date: "2026-11-15", kcal: null, protein_g: 400, water_l: 0 }),
    ],
    weightRolling7: Array(11).fill(null),
    range: "3m",
    targets,
    goalWeightKg: 95,
  });

  assert.equal(model.condensed, false);
  assert.equal(model.averages.kcalPerDay, 1300);
  assert.equal(model.averages.kcalLine, 1300);
  assert.equal(meanOfLogged([2000, null, 1000]), 1500);
  assert.equal(sumOfLogged([2000, null, 1000]), 3000);
  assert.equal(averageLineValue(1300, true), 9100);
  assert.equal(averageLineValue(1300, false), 1300);
  assert.equal(averageLineValue(null, true), null);
});

test("a partial week still uses the full weekly target", () => {
  const model = buildDietChartModel({
    days: [day({ date: "2026-11-13", kcal: 1800, protein_g: 140, water_l: 2.5, weight_kg: 99 })],
    weightRolling7: [104],
    range: "3m",
    targets,
    goalWeightKg: 95,
  });
  assert.deepEqual(model.kcal, [1800]);
  assert.equal(model.targets.calories_kcal, 2000);
  assert.equal(model.averages.kcalPerDay, 1800);
  assert.equal(model.averages.kcalLine, 1800);
  assert.equal(model.weightKg[0], 99);
  assert.equal(model.weightAvg7[0], 104);
});

test("cumulative lines keep history from before the selected window", () => {
  const model = buildDietChartModel({
    days: [
      day({
        date: "2026-10-01",
        kcal: 2000,
        whoop_burn_kcal: 2500,
        deficit_kcal: 500,
        cumulative_deficit_kcal: 500,
      }),
      day({
        date: "2026-11-13",
        kcal: 1800,
        whoop_burn_kcal: 2500,
        deficit_kcal: 700,
        cumulative_deficit_kcal: 1200,
      }),
    ],
    weightRolling7: [100, 99],
    range: "4w",
    targets,
    goalWeightKg: 95,
  });

  assert.deepEqual(model.labels, ["2026-11-13"]);
  assert.deepEqual(model.deficitWhoop, [1200]);
  assert.deepEqual(model.deficitFixed, [1800]);
});

test("the plotted series and the header averages use the same period", () => {
  const end = "2026-11-30";
  const days: RangeDay[] = [];
  for (let index = 0; index < 100; index += 1) {
    const date = shiftIsoDate(end, -(99 - index));
    days.push(day({ date, kcal: index < 86 ? 9000 : 1000, protein_g: 10, fibre_g: 1.5 }));
  }
  const rolling = days.map(() => null);
  const two = buildDietChartModel({ days, weightRolling7: rolling, range: "2w", targets, goalWeightKg: 95 });
  assert.equal(two.dates.length, 14);
  assert.equal(two.dates[0], "2026-11-17");
  assert.equal(two.dates.at(-1), end);
  assert.equal(two.averages.kcalPerDay, 1000);
  const four = buildDietChartModel({ days, weightRolling7: rolling, range: "4w", targets, goalWeightKg: 95 });
  assert.equal(four.dates.length, 28);
  assert.equal(four.dates[0], shiftIsoDate(end, -27));
  const three = buildDietChartModel({ days, weightRolling7: rolling, range: "3m", targets, goalWeightKg: 95 });
  assert.equal(three.dates.length, 91);
  assert.equal(three.dates[0], shiftIsoDate(end, -90));
  const all = buildDietChartModel({ days, weightRolling7: rolling, range: "all", targets, goalWeightKg: 95 });
  assert.equal(all.dates.length, 100);
  assert.ok((all.averages.kcalPerDay ?? 0) > 1000);
});

test("an open today stays off the WHOOP line and the averages", () => {
  const model = buildDietChartModel({
    days: [
      day({ date: "2026-11-13", kcal: 2000, protein_g: 160, water_l: 3, whoop_burn_kcal: 2300, cycle_closed: true }),
      day({ date: "2026-11-14", kcal: 1800, protein_g: 150, water_l: 2, whoop_burn_kcal: 2200, cycle_closed: true }),
      day({
        date: "2026-11-15",
        kcal: 500,
        protein_g: 40,
        water_l: 0.5,
        whoop_burn_kcal: 120,
        cycle_closed: false,
      }),
    ],
    weightRolling7: [null, null, null],
    range: "4w",
    targets,
    goalWeightKg: 95,
    today: "2026-11-15",
  });

  assert.equal(isOpenToday({ date: "2026-11-15", cycle_closed: false }, "2026-11-15"), true);
  assert.equal(isOpenToday({ date: "2026-11-14", cycle_closed: false }, "2026-11-15"), false);
  assert.deepEqual(model.kcal, [2000, 1800, 500]);
  assert.deepEqual(model.whoopKcal, [2300, 2200, null]);
  assert.deepEqual(model.inProgress, [false, false, true]);
  assert.equal(model.openToday, true);
  assert.equal(model.averages.kcalPerDay, 1900);
  assert.equal(model.averages.proteinPerDay, 155);
  assert.equal(model.averages.waterPerDay, 2.5);
  assert.equal(model.averages.kcalLine, 1900);
});

test("a closed today counts toward the WHOOP line and the average", () => {
  const model = buildDietChartModel({
    days: [
      day({ date: "2026-11-14", kcal: 1800, protein_g: 140, water_l: 2, whoop_burn_kcal: 2100 }),
      day({
        date: "2026-11-15",
        kcal: 2000,
        protein_g: 170,
        water_l: 3,
        whoop_burn_kcal: 2400,
        cycle_closed: true,
      }),
    ],
    weightRolling7: [null, null],
    range: "4w",
    targets,
    goalWeightKg: 95,
    today: "2026-11-15",
  });

  assert.deepEqual(model.whoopKcal, [2100, 2400]);
  assert.equal(model.openToday, false);
  assert.equal(model.averages.kcalPerDay, 1900);
  assert.equal(model.averages.proteinPerDay, 155);
});

test("weekly totals keep today's food and drop an open WHOOP burn", () => {
  const model = buildDietChartModel({
    days: [
      day({ date: "2026-11-09", kcal: 2000, protein_g: 150, water_l: 3, whoop_burn_kcal: 2200, cycle_closed: true }),
      day({
        date: "2026-11-15",
        kcal: 400,
        protein_g: 30,
        water_l: 1,
        whoop_burn_kcal: 80,
        cycle_closed: false,
      }),
    ],
    weightRolling7: [null, null],
    range: "all",
    targets,
    goalWeightKg: 95,
    today: "2026-11-15",
  });

  assert.equal(model.condensed, false);
  assert.deepEqual(model.kcal, [2000, 400]);
  assert.deepEqual(model.whoopKcal, [2200, null]);
  assert.deepEqual(model.inProgress, [false, true]);
  assert.equal(model.averages.kcalPerDay, 2000);
  assert.equal(model.averages.proteinPerDay, 150);
  assert.equal(model.averages.waterPerDay, 3);
});

test("average stat lines stay per day", () => {
  assert.equal(formatKcalPerDay(1842.4), "Avg 1,842 kcal/day");
  assert.equal(formatProteinPerDay(150.6), "Avg 151 g/day");
  assert.equal(formatFibrePerDay(18.2), "Avg 18.2 g/day");
  assert.equal(formatFibrePerDay(18), "Avg 18.0 g/day");
  assert.equal(formatWaterPerDay(2.55), "Avg 2.6 L/day");
  assert.equal(formatKcalPerDay(null), null);
  assert.equal(formatWaterPerDay(null), null);
});

test("chart window indices pad half a slot on each side", () => {
  assert.deepEqual(chartWindowIndices(5, 10, 20), { start: 4, end: 11 });
  assert.deepEqual(chartWindowIndices(0, 2, 3), { start: 0, end: 2 });
  assert.deepEqual(chartWindowIndices(8, 9, 10), { start: 7, end: 9 });
  assert.deepEqual(chartWindowIndices(5, 10, 20, 1), { start: 4, end: 11 });
});

test("x edge padding is one category width; inset is half a slot clamped", () => {
  assert.equal(chartXEdgePaddingPx(280, 28), 10);
  assert.equal(chartXEdgePaddingPx(0, 10), 0);
  assert.equal(chartXEdgeInsetPx(280, 28), 8);
  assert.equal(chartXEdgeInsetPx(280, 14), 10);
  assert.equal(chartXEdgeInsetPx(700, 28), 12);
  assert.equal(chartXEdgeInsetPx(100, 28), 8);
});

test("logged fibre follows food days and treats missing as zero", () => {
  assert.equal(loggedFibre({ kcal: null, fibre_g: 12 }), null);
  assert.equal(loggedFibre({ kcal: 2000, fibre_g: 12 }), 12);
  assert.equal(loggedFibre({ kcal: 2000, fibre_g: undefined }), 0);
});
