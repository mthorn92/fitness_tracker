import assert from "node:assert/strict";
import test from "node:test";
import {
  ANCHOR_TDEE_KCAL,
  blendedBandHalfWidth,
  blendedMaintenance,
  fixedChartLabel,
  logDayNumber,
  maintenanceBlendWeight,
} from "./maintenance-blend";

test("days 1 and 21 stay on the 2,800 anchor and hide the band", () => {
  assert.equal(ANCHOR_TDEE_KCAL, 2800);
  assert.equal(maintenanceBlendWeight(1), 0);
  assert.equal(maintenanceBlendWeight(21), 0);
  assert.equal(blendedMaintenance(1, 3100), 2800);
  assert.equal(blendedMaintenance(21, 3100), 2800);
  assert.equal(blendedBandHalfWidth(1, 80), null);
  assert.equal(blendedBandHalfWidth(21, 80), null);
});

test("day 22 starts the seven-day ramp", () => {
  assert.equal(maintenanceBlendWeight(22), 1 / 7);
  const blended = blendedMaintenance(22, 3500);
  assert.ok(Math.abs(blended - ((6 / 7) * 2800 + (1 / 7) * 3500)) < 1e-9);
  assert.ok(Math.abs((blendedBandHalfWidth(22, 70) ?? NaN) - 10) < 1e-9);
});

test("day 28 and later use the calculated maintenance", () => {
  assert.equal(maintenanceBlendWeight(28), 1);
  assert.equal(maintenanceBlendWeight(40), 1);
  assert.equal(blendedMaintenance(28, 2900), 2900);
  assert.equal(blendedBandHalfWidth(28, 50), 50);
});

test("a missing calculated value stays on the anchor", () => {
  assert.equal(blendedMaintenance(22, null), 2800);
  assert.equal(blendedMaintenance(28, undefined), 2800);
  assert.equal(blendedMaintenance(25, Number.NaN), 2800);
  assert.equal(blendedBandHalfWidth(25, null), null);
});

test("a mid-blend day mixes the anchor and the calculated value", () => {
  assert.equal(maintenanceBlendWeight(25), 4 / 7);
  const blended = blendedMaintenance(25, 3100);
  const expected = (3 / 7) * 2800 + (4 / 7) * 3100;
  assert.ok(Math.abs(blended - expected) < 1e-9);
  assert.ok(Math.abs((blendedBandHalfWidth(25, 70) ?? NaN) - 40) < 1e-9);
  assert.equal(logDayNumber("2026-11-09", "2026-11-09"), 1);
  assert.equal(logDayNumber("2026-11-09", "2026-11-29"), 21);
  assert.equal(logDayNumber("2026-11-09", "2026-12-04"), 26);
  assert.equal(fixedChartLabel(), "Fixed 2,800");
});
