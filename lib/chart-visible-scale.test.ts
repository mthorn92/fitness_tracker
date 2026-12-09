import assert from "node:assert/strict";
import test from "node:test";
import {
  chartIndexWindow,
  chartWindowMaxStart,
  latestChartWindow,
  niceAxisBounds,
  valuesInWindow,
  yBoundsForValues,
} from "./chart-visible-scale";

test("the latest window is the last 28 days and shorter series stay whole", () => {
  assert.deepEqual(latestChartWindow(100, 28), { start: 72, end: 99 });
  assert.equal(latestChartWindow(100, 28).end - latestChartWindow(100, 28).start + 1, 28);
  assert.deepEqual(latestChartWindow(28, 28), { start: 0, end: 27 });
  assert.deepEqual(latestChartWindow(10, 28), { start: 0, end: 9 });
  assert.deepEqual(latestChartWindow(0, 28), { start: 0, end: -1 });
  assert.equal(chartWindowMaxStart(100, 28), 72);
  assert.equal(chartWindowMaxStart(10, 28), 0);
});

test("a window start clamps into the series and keeps the visible length", () => {
  assert.deepEqual(chartIndexWindow(90, 10, 28), { start: 10, end: 37 });
  assert.equal(chartIndexWindow(90, 10, 28).end - chartIndexWindow(90, 10, 28).start + 1, 28);
  assert.deepEqual(chartIndexWindow(90, -4, 28), { start: 0, end: 27 });
  assert.deepEqual(chartIndexWindow(90, 80, 28), { start: 62, end: 89 });
  assert.deepEqual(chartIndexWindow(90, 10.6, 28), { start: 11, end: 38 });
  assert.deepEqual(chartIndexWindow(90, Number.NaN, 28), latestChartWindow(90, 28));
});

test("window values are only the days inside the inclusive range", () => {
  const kcal = [10, 20, 30, 40];
  const burn = [1, 2, 3, 4];
  assert.deepEqual(valuesInWindow([kcal, burn], { start: 1, end: 2 }), [20, 30, 2, 3]);
  assert.deepEqual(valuesInWindow([kcal], { start: 0, end: -1 }), []);
});

test("y bounds pad the visible values", () => {
  const bounds = yBoundsForValues([10, 20]);
  assert.ok(bounds);
  assert.ok(Math.abs(bounds.min - 9.2) < 1e-9);
  assert.ok(Math.abs(bounds.max - 20.8) < 1e-9);
});

test("a nearby reference line is kept and a far one is left out", () => {
  const near = yBoundsForValues([96, 110], { referenceLines: [95] });
  assert.ok(near);
  assert.ok(near.min <= 95);
  assert.ok(near.max >= 110);

  const far = yBoundsForValues([110, 112], { referenceLines: [95] });
  assert.ok(far);
  assert.ok(far.min > 100);
  assert.ok(far.max < 120);
});

test("beginAtZero keeps the y-axis minimum at zero for bar charts", () => {
  const bounds = yBoundsForValues([50, 120, 170], { beginAtZero: true });
  assert.ok(bounds);
  assert.equal(bounds.min, 0);
  assert.ok(bounds.max > 170);
});

test("beginAtZero still honors a target line in range", () => {
  const bounds = yBoundsForValues([140, 160, 185], { beginAtZero: true, referenceLines: [170] });
  assert.ok(bounds);
  assert.equal(bounds.min, 0);
  assert.ok(bounds.max >= 170);
});

test("beginAtZero includes zero and still fits values below it", () => {
  const positive = yBoundsForValues([40, 80], { beginAtZero: true });
  assert.equal(positive?.min, 0);
  assert.ok((positive?.max ?? 0) > 80);

  const negative = yBoundsForValues([-20, 10], { beginAtZero: true });
  assert.ok((negative?.min ?? 0) < -20);
  assert.ok((negative?.max ?? 0) > 10);
});

test("fitted scaling can dip below zero for line charts", () => {
  const bounds = yBoundsForValues([50, 55], {});
  assert.ok(bounds);
  assert.ok(bounds.min < 50);
});

test("an empty window has no y bounds", () => {
  assert.equal(yBoundsForValues([null, undefined]), null);
});

test("nice axis bounds sit on a round grid and still cover the values", () => {
  const kcal = niceAxisBounds(0, 2757, true);
  assert.equal(kcal.min, 0);
  assert.ok(kcal.max >= 2757);
  assert.equal(kcal.max % kcal.step, 0);

  const weight = niceAxisBounds(98.4, 102.6, false);
  assert.ok(weight.min <= 98.4);
  assert.ok(weight.max >= 102.6);
  assert.ok(weight.step <= 1);

  const negative = niceAxisBounds(-22, 12, true);
  assert.ok(negative.min < 0);
});