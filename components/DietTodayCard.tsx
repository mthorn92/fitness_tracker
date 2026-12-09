"use client";

import { useEffect, useState } from "react";
import { rollingNutrientMeans, type NutrientMeans } from "@/lib/calorie-average";
import { clampPercent, formatNumber, shiftIsoDate } from "@/lib/format";
import { formatWeightDelta, latestWeighIn, rollingWeightDelta, type WeightDelta } from "@/lib/weight-delta";
import { phaseLengthDays, phaseProgress, type CaloriePhase } from "@/lib/phases";
import type { DietDashboardView } from "@/lib/types";
import type { WeighIn } from "@/lib/weight-delta";

const COUNTDOWN_RING = 96;
const COUNTDOWN_STROKE = 5;
const COUNTDOWN_RADIUS = (COUNTDOWN_RING - COUNTDOWN_STROKE) / 2;
const COUNTDOWN_CIRCUMFERENCE = 2 * Math.PI * COUNTDOWN_RADIUS;

function kcalDigits(value: number): 0 | 1 {
  return Number.isInteger(value) ? 0 : 1;
}

const SPAN_COLUMNS = [
  { key: "1w", label: "1W", days: 7 },
  { key: "2w", label: "2W", days: 14 },
  { key: "3w", label: "3W", days: 21 },
] as const;

function spanWeight(delta: WeightDelta): { text: string; tone: "down" | "up" | "flat" } {
  const shown = formatWeightDelta(delta.deltaKg);
  if (shown.direction === "none" || delta.deltaKg == null) return { text: "—", tone: "flat" };
  if (shown.direction === "flat") return { text: "0.0", tone: "flat" };
  const kg = formatNumber(Math.abs(Math.round(delta.deltaKg * 10) / 10), 1);
  const sign = shown.direction === "down" ? "−" : "+";
  return { text: `${sign}${kg}`, tone: shown.direction === "down" ? "down" : "up" };
}

function formatMean(value: number | null, digits: number): string {
  return value == null ? "—" : formatNumber(value, digits);
}

function whoopBurnLabel(kcal: number | null | undefined): string {
  if (kcal == null || !Number.isFinite(kcal) || kcal <= 0) return "—";
  return `${formatNumber(kcal, 0)} kcal`;
}

function phaseWeightSubtitle(
  points: readonly WeighIn[],
  phase: CaloriePhase,
  asOf: string,
  goalKg: number,
): { change: string | null; changeTone: "down" | "up" | "flat"; toGoal: string } {
  const weighIns = points.filter((point) => point.date >= phase.start && point.date <= asOf);
  const first = weighIns[0] ?? null;
  const last = weighIns[weighIns.length - 1] ?? null;
  let change: string | null = null;
  let changeTone: "down" | "up" | "flat" = "flat";
  if (first && last) {
    const delta = last.kg - first.kg;
    const rounded = Math.round(delta * 10) / 10;
    if (rounded !== 0) {
      const kg = formatNumber(Math.abs(rounded), 1);
      changeTone = rounded < 0 ? "down" : "up";
      change = `${rounded < 0 ? "↓" : "↑"}${kg}`;
    }
  }
  const latest = last ?? latestWeighIn(points, asOf);
  const toGoal =
    latest && Number.isFinite(goalKg)
      ? `${formatNumber(Math.abs(Math.round((latest.kg - goalKg) * 10) / 10), 1)} to goal`
      : "—";
  return { change, changeTone, toGoal };
}

function MacroRow({
  label,
  macro,
  current,
  target,
  unit,
  warnWhenOver,
}: {
  label: string;
  macro: "protein" | "carbs" | "fat" | "fibre" | "water";
  current: number;
  target: number;
  unit: string;
  warnWhenOver: boolean;
}) {
  const over = warnWhenOver && target > 0 && current > target;
  const shown = `${formatNumber(current, 1)} / ${formatNumber(target, Number.isInteger(target) ? 0 : 1)} ${unit}`;
  const meterMax = Math.max(target, 0);
  return (
    <div className={`daily-macro-row${over ? " is-over" : ""}`}>
      <div className="daily-macro-head">
        <span className="daily-macro-k">{label}</span>
        <span className="daily-macro-v">{shown}</span>
      </div>
      <div
        className={`daily-macro-bar${over ? " over" : ""}`}
        data-macro={macro}
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={meterMax}
        aria-valuenow={Math.min(Math.max(current, 0), meterMax)}
        aria-valuetext={over ? `${shown}, over target` : shown}
      >
        <span style={{ width: `${clampPercent(current, target)}%` }} />
      </div>
    </div>
  );
}

function PhaseCountdown({
  daysLeft,
  phase,
  progress,
  dayOf,
  totalDays,
  lastDay,
}: {
  daysLeft: number;
  phase: CaloriePhase;
  progress: number;
  dayOf: number;
  totalDays: number;
  lastDay: boolean;
}) {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 0));
  const full = clamped >= 0.999;
  const label = lastDay ? "Last day" : "days to go";
  const phaseLine = `${phase.name} · day ${formatNumber(dayOf)} of ${formatNumber(totalDays)}`;

  return (
    <div
      className="daily-countdown"
      role="meter"
      aria-label={phase.name}
      aria-valuemin={0}
      aria-valuemax={totalDays}
      aria-valuenow={Math.min(Math.max(totalDays - daysLeft, 0), totalDays)}
      aria-valuetext={
        lastDay ? `Last day of ${phase.name}` : `${formatNumber(daysLeft)} days to go in ${phase.name}`
      }
    >
      <div className="daily-countdown-ring">
        <svg viewBox={`0 0 ${COUNTDOWN_RING} ${COUNTDOWN_RING}`} aria-hidden="true">
          <circle
            className="daily-countdown-track"
            cx={COUNTDOWN_RING / 2}
            cy={COUNTDOWN_RING / 2}
            r={COUNTDOWN_RADIUS}
            fill="none"
            strokeWidth={COUNTDOWN_STROKE}
          />
          {clamped > 0 ? (
            <circle
              className="daily-countdown-fill"
              cx={COUNTDOWN_RING / 2}
              cy={COUNTDOWN_RING / 2}
              r={COUNTDOWN_RADIUS}
              fill="none"
              strokeWidth={COUNTDOWN_STROKE}
              strokeLinecap={full ? undefined : "round"}
              strokeDasharray={full ? undefined : `${COUNTDOWN_CIRCUMFERENCE} ${COUNTDOWN_CIRCUMFERENCE}`}
              strokeDashoffset={full ? undefined : COUNTDOWN_CIRCUMFERENCE * (1 - clamped)}
              transform={`rotate(-90 ${COUNTDOWN_RING / 2} ${COUNTDOWN_RING / 2})`}
            />
          ) : null}
        </svg>
        <span className="daily-countdown-num" aria-hidden="true">
          {formatNumber(daysLeft)}
        </span>
      </div>
      <p className="daily-countdown-cap" aria-hidden="true">
        {label}
      </p>
      <p className="daily-countdown-phase" aria-hidden="true">
        {phaseLine}
      </p>
    </div>
  );
}

export function DietTodayCard({
  data,
  today: calendarToday,
}: {
  data: DietDashboardView;
  today: string;
}) {
  const { today, targets } = data;
  const kcal = today.kcal ?? 0;
  const digits = kcalDigits(kcal);
  const kcalLabel = formatNumber(kcal, digits);
  const selected = today.date;
  const asOf = selected < calendarToday ? selected : calendarToday;
  const averageAnchor = selected < calendarToday ? shiftIsoDate(selected, 1) : calendarToday;
  const nutrientDays = data.days.map((day) => ({
    date: day.date,
    kcal: day.kcal,
    protein_g: day.protein_g,
    carbs_g: day.carbs_g,
    fat_g: day.fat_g,
    fibre_g: day.fibre_g,
    water_l: day.water_l,
  }));
  const spans = SPAN_COLUMNS.map((column) => {
    const nutrients: NutrientMeans = rollingNutrientMeans(nutrientDays, averageAnchor, column.days);
    const delta = rollingWeightDelta(data.weight_points, asOf, column.days);
    return { ...column, nutrients, weight: spanWeight(delta), weightDetail: delta.detail };
  });
  const phase = data.phase_board;
  const phaseDays = phase ? phaseLengthDays(phase.phase) : 0;
  const lastDay = phase?.daysLeft === 1;
  const latest = latestWeighIn(data.weight_points, asOf);
  const weightSub = phase
    ? phaseWeightSubtitle(data.weight_points, phase.phase, asOf, data.goal_weight_kg)
    : {
        change: null,
        changeTone: "flat" as const,
        toGoal: latest
          ? `${formatNumber(Math.abs(Math.round((latest.kg - data.goal_weight_kg) * 10) / 10), 1)} to goal`
          : "—",
      };
  const dayOf = phase && phaseDays > 0 ? phaseDays - phase.daysLeft + 1 : 0;
  const phaseProgressShare = phase ? phaseProgress(selected, phase.phase) : 0;
  const [whoopBurnKcal, setWhoopBurnKcal] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;

    void (async () => {
      setWhoopBurnKcal(null);
      try {
        const response = await fetch(
          `/api/whoop/daily?date=${encodeURIComponent(selected)}&refresh=auto`,
        );
        if (!response.ok || cancelled) return;
        const body: {
          connected?: boolean;
          days?: Array<{ date: string; kcal: number | null }>;
        } = await response.json();
        if (cancelled || !body.connected) return;
        const row = body.days?.find((day) => day.date === selected) ?? body.days?.[0];
        const kcal = row?.kcal;
        if (kcal != null && Number.isFinite(kcal) && kcal > 0) {
          setWhoopBurnKcal(kcal);
        }
      } catch {
        // Show dash on failure.
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [selected]);

  const weightDown = weightSub.changeTone === "down";

  return (
    <section className="card daily-tile" data-tab-group="diet" data-tile="daily">
      <h2 className="daily-tile-title">{today.label}</h2>
      <div className="daily-stack">
        <div className="daily-hero-row">
          <p className="daily-hero-val daily-hero-val-eaten">
            {kcalLabel} <span className="daily-hero-unit">kcal</span>
          </p>
          <p className="daily-hero-val daily-hero-val-whoop">{whoopBurnLabel(whoopBurnKcal)}</p>
          <p className={`daily-hero-val daily-hero-val-weight${weightDown ? " is-down" : ""}`}>
            {latest ? formatNumber(latest.kg, 1) : "—"}{" "}
            {latest ? <span className="daily-hero-unit">kg</span> : null}
          </p>
          <p className="daily-hero-cap">consumed</p>
          <p className="daily-hero-cap">burned so far</p>
          <p className="daily-hero-sub">
            {weightSub.change ? (
              <span className={weightSub.changeTone === "down" ? "is-down" : "is-up"}>{weightSub.change}</span>
            ) : null}
            {weightSub.change ? " · " : null}
            <span>{weightSub.toGoal}</span>
          </p>
        </div>
        <div className="daily-rule" aria-hidden="true" />

        <table className="daily-span" aria-label="1, 2 and 3 week averages">
          <thead>
            <tr>
              <th scope="col" />
              {spans.map((span) => (
                <th key={span.key} scope="col">
                  {span.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">Calories kcal</th>
              {spans.map((span) => (
                <td key={span.key}>{formatMean(span.nutrients.kcal, 0)}</td>
              ))}
            </tr>
            <tr>
              <th scope="row">Weight kg</th>
              {spans.map((span) => (
                <td
                  key={span.key}
                  className={span.weight.tone === "flat" ? undefined : `is-${span.weight.tone}`}
                  title={span.weight.text === "—" ? undefined : span.weightDetail}
                >
                  {span.weight.text}
                </td>
              ))}
            </tr>
            {(
              [
                ["protein", "Protein g", "proteinG"],
                ["carbs", "Carbs g", "carbsG"],
                ["fat", "Fat g", "fatG"],
                ["fibre", "Fibre g", "fibreG"],
                ["water", "Water L", "waterL"],
              ] as const
            ).map(([macro, label, field]) => (
              <tr key={macro}>
                <th scope="row">
                  <span className="daily-span-dot" data-macro={macro} aria-hidden="true" />
                  {label}
                </th>
                {spans.map((span) => (
                  <td key={span.key}>{formatMean(span.nutrients[field], macro === "water" ? 2 : 1)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        <div className="daily-rule daily-rule-end" aria-hidden="true" />

        <div className="daily-macros">
          <MacroRow
            label="Protein"
            macro="protein"
            current={today.protein_g}
            target={targets.protein_g}
            unit="g"
            warnWhenOver={false}
          />
          <MacroRow
            label="Carbs"
            macro="carbs"
            current={today.carbs_g}
            target={targets.carbs_g}
            unit="g"
            warnWhenOver
          />
          <MacroRow label="Fat" macro="fat" current={today.fat_g} target={targets.fat_g} unit="g" warnWhenOver />
          <div className="daily-macro-row">
            <div className="daily-macro-head">
              <span className="daily-macro-k">Fibre</span>
              <span className="daily-macro-v">{formatNumber(today.fibre_g, 1)} g</span>
            </div>
          </div>
          <MacroRow
            label="Water"
            macro="water"
            current={today.water_l}
            target={targets.water_l}
            unit="L"
            warnWhenOver={false}
          />
        </div>

        {phase ? (
          <PhaseCountdown
            daysLeft={phase.daysLeft}
            phase={phase.phase}
            progress={phaseProgressShare}
            dayOf={dayOf}
            totalDays={phaseDays}
            lastDay={lastDay ?? false}
          />
        ) : null}
      </div>
    </section>
  );
}