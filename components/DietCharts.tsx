"use client";

import { useEffect, useMemo, useRef, type RefObject } from "react";
import { DASHBOARD_TAB_EVENT } from "@/components/dashboard-tab";
import type { Chart, ChartConfiguration, ChartDataset, Plugin, TooltipItem } from "chart.js";
import {
  CHART_VISIBLE_DAYS,
  CHART_X_EDGE_DAYS,
  chartWindowIndices,
  chartXEdgePaddingPx,
  formatProteinPerDay,
  type DietChartModel,
} from "@/lib/chart-range";
import {
  chartIndexWindow,
  latestChartWindow,
  niceAxisBounds,
  valuesInWindow,
  yBoundsForValues,
  type ChartIndexWindow,
} from "@/lib/chart-visible-scale";
import { proteinAxis, targetAxis } from "@/lib/chart-scale";
import { formatChartHoverValue, type ChartHoverUnit } from "@/lib/chart-tooltip";
import { formatNumber, formatShortDate } from "@/lib/format";
import {
  ANCHOR_TDEE_KCAL,
  blendedBandHalfWidth,
  blendedMaintenance,
  fixedChartLabel,
  logDayNumber,
} from "@/lib/maintenance-blend";
import {
  buildObservedTdeeModel,
  formatTdeeRange,
  maintenanceForCompletedDays,
  TDEE_WINDOW_DAYS,
} from "@/lib/observed-tdee";
import type { DietDashboardView } from "@/lib/types";

const chartLibrary = typeof window === "undefined" ? null : import("chart.js");

function cssVar(name: string, fallback: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

/** Chart.js throws or draws nothing on NaN, Infinity, or a numeric string. */
function chartPoint(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** Diagonal hatch so today's unfinished bar reads differently from a completed day. */
function hexAlpha(c: string, a: number): string {
  if (c.startsWith("#") && c.length === 7) {
    const r = parseInt(c.slice(1, 3), 16);
    const g = parseInt(c.slice(3, 5), 16);
    const b = parseInt(c.slice(5, 7), 16);
    return `rgba(${r}, ${g}, ${b}, ${a})`;
  }
  return c;
}

/** Same stroke, markers, and gaps for both cumulative-deficit lines. */
function equalDeficitLine(
  label: string,
  color: string,
  data: Array<number | null>,
  borderWidth = 2.4,
  order = 2,
) {
  return {
    label,
    data,
    borderColor: color,
    backgroundColor: color,
    borderWidth,
    pointRadius: 3,
    pointHoverRadius: 4,
    pointBackgroundColor: color,
    pointBorderColor: color,
    pointBorderWidth: 1,
    pointStyle: "circle" as const,
    fill: false as const,
    tension: 0.2,
    spanGaps: false,
    yAxisID: "y",
    order,
  };
}

function formatAxisTick(value: string | number): string {
  const number = Number(value);
  if (!Number.isFinite(number)) return "";
  return Math.round(number).toLocaleString("en-AU");
}

function weightYBounds(values: Array<number | null | undefined>): { min: number; max: number } {
  let min = 95;
  let max = 105;
  for (const value of values) {
    if (value == null || !Number.isFinite(value)) continue;
    while (value < min) min -= 5;
    while (value > max) max += 5;
  }
  return { min, max };
}

function splitBurnBars(
  kcal: Array<number | null>,
  whoop: Array<number | null>,
): { under: Array<number | null>; over: Array<number | null>; missing: Array<number | null> } {
  const under: Array<number | null> = [];
  const over: Array<number | null> = [];
  const missing: Array<number | null> = [];
  for (let index = 0; index < kcal.length; index += 1) {
    const food = kcal[index];
    if (food == null) {
      under.push(null);
      over.push(null);
      missing.push(null);
      continue;
    }
    const burn = whoop[index];
    if (burn == null) {
      under.push(null);
      over.push(null);
      missing.push(food);
      continue;
    }
    missing.push(null);
    if (food <= burn) {
      under.push(food);
      over.push(null);
    } else {
      under.push(null);
      over.push(food);
    }
  }
  return { under, over, missing };
}

function lastFinite(values: Array<number | null>): number {
  for (let index = values.length - 1; index >= 0; index -= 1) {
    const value = values[index];
    if (value != null && Number.isFinite(value)) return value;
  }
  return 0;
}

function hoverUnit(yTitle?: string): ChartHoverUnit | null {
  if (yTitle === "kcal" || yTitle === "kg" || yTitle === "g" || yTitle === "L") return yTitle;
  return null;
}

function parsedHoverY(parsed: unknown): number | null {
  if (typeof parsed === "number") return Number.isFinite(parsed) ? parsed : null;
  if (parsed && typeof parsed === "object" && "y" in parsed) {
    const y = (parsed as { y: unknown }).y;
    return typeof y === "number" && Number.isFinite(y) ? y : null;
  }
  return null;
}

/** Hover text for every Diet chart. Exercise kcal titles use the same rounding. */
function chartHoverTooltip(
  unit: ChartHoverUnit,
  averageStat?: string | null,
  hideLabel?: (label: string) => boolean,
) {
  return {
    filter(item: { parsed: unknown; dataset: { label?: string } }) {
      const name = item.dataset.label ?? "";
      if (hideLabel?.(name)) return false;
      if (name === "Average" && averageStat) return true;
      return parsedHoverY(item.parsed) != null;
    },
    callbacks: {
      label(context: TooltipItem<"bar">) {
        const name = context.dataset.label ?? "";
        if (name === "Average" && averageStat) return averageStat;
        const value = parsedHoverY(context.parsed);
        if (value == null) return "";
        const formatted = formatChartHoverValue(value, unit);
        return name ? `${name}: ${formatted}` : formatted;
      },
    },
  };
}

const CHART_LAYOUT_BASE = { top: 8, right: 4, bottom: 0, left: 0 } as const;

function baseOpts(yTitle?: string, beginAtZero = false) {
  const muted = cssVar("--muted", "#6b6964");
  const line = cssVar("--line", "#e4e0d8");
  const ticks = { padding: 6, maxRotation: 0 as const, autoSkip: true, maxTicksLimit: 6 };
  const unit = hoverUnit(yTitle);
  return {
    responsive: true,
    maintainAspectRatio: false,
    layout: { padding: { ...CHART_LAYOUT_BASE } },
    interaction: { mode: "index" as const, intersect: false },
    plugins: {
      legend: { display: true, position: "bottom" as const },
      ...(unit ? { tooltip: chartHoverTooltip(unit) } : {}),
    },
    scales: {
      x: { offset: true, grid: { display: false }, ticks, border: { display: false } },
      y: {
        grid: { color: line, drawTicks: false },
        ticks,
        border: { display: false },
        title: yTitle ? { display: true, text: yTitle, color: muted } : undefined,
        beginAtZero,
      },
    },
  };
}

export type DietChartRefs = {
  weight: RefObject<HTMLCanvasElement | null>;
  deficit: RefObject<HTMLCanvasElement | null>;
  calories: RefObject<HTMLCanvasElement | null>;
  protein: RefObject<HTMLCanvasElement | null>;
};

/** Faint column behind the selected day on the weight, burn, and deficit charts. */
function selectedBand(index: number | null, color: string): Plugin {
  return {
    id: "selectedBand",
    beforeDatasetsDraw(chart) {
      if (index == null || index < 0) return;
      const scale = chart.scales.x;
      const area = chart.chartArea;
      if (!scale || !area) return;
      const labels = chart.data.labels?.length ?? 0;
      if (index >= labels) return;
      const x = scale.getPixelForValue(index);
      if (!Number.isFinite(x) || x < area.left || x > area.right) return;
      const step = labels > 1 ? Math.abs(scale.getPixelForValue(1) - scale.getPixelForValue(0)) : 28;
      const width = Math.max(12, Math.min(step * 0.72, area.width));
      // The first and last days sit on the plot edge. Keep the column inside it.
      const left = Math.max(area.left, x - width / 2);
      const right = Math.min(area.right, x + width / 2);
      if (right - left < 1) return;
      const ctx = chart.ctx;
      ctx.save();
      ctx.fillStyle = hexAlpha(color, 0.08);
      ctx.fillRect(left, area.top, right - left, area.bottom - area.top);
      ctx.restore();
    },
  };
}

function finiteMax(values: Array<number | null | undefined>): number {
  let max = 0;
  for (const value of values) {
    if (value != null && Number.isFinite(value)) max = Math.max(max, value);
  }
  return max;
}

function targetScale(
  yTitle: string,
  target: number,
  values: Array<number | null | undefined>,
  reserveLabel: boolean,
  axisFor: (target: number, dataMax: number) => { step: number; max: number } = targetAxis,
  left = 0,
  axisFont = 0,
) {
  const axis = axisFor(target, finiteMax(values));
  const base = baseOpts(yTitle, true);
  const yTicks = {
    ...base.scales.y.ticks,
    stepSize: axis.step,
    autoSkip: false,
    maxTicksLimit: 24,
    ...(axisFont ? { font: { size: axisFont } } : {}),
  };
  return {
    ...base,
    layout: {
      padding: { top: axisFont ? 18 : 8, right: reserveLabel ? 68 : 4, bottom: 0, left },
    },
    scales: {
      ...base.scales,
      x: axisFont
        ? { ...base.scales.x, ticks: { ...base.scales.x.ticks, font: { size: Math.max(12, axisFont - 1) } } }
        : base.scales.x,
      y: {
        ...base.scales.y,
        min: 0,
        max: axis.max,
        ticks: {
          ...yTicks,
          callback(value: string | number) {
            const number = Number(value);
            if (!Number.isFinite(number)) return "";
            if (Math.abs(number - Math.round(number)) < 1e-6) {
              return Math.round(number).toLocaleString("en-AU");
            }
            return number.toLocaleString("en-AU", { maximumFractionDigits: 1 });
          },
        },
      },
    },
  };
}

/** One day of horizontal breathing room at each end of the category axis. */
function xEdgeGapPlugin(labelCount: number): Plugin {
  return {
    id: "xEdgeGap",
    beforeUpdate(chart) {
      if (labelCount < 1) return;
      const gap = chartXEdgePaddingPx(chart.width, labelCount) * CHART_X_EDGE_DAYS;
      const layout = chart.options.layout ?? {};
      const rawPad = layout.padding;
      const prior: { top?: number; right?: number; bottom?: number; left?: number } =
        typeof rawPad === "number"
          ? { top: rawPad, right: rawPad, bottom: rawPad, left: rawPad }
          : typeof rawPad === "object" && rawPad != null && !Array.isArray(rawPad)
            ? (rawPad as { top?: number; right?: number; bottom?: number; left?: number })
            : {};
      chart.options.layout = {
        ...layout,
        padding: {
          top: prior.top ?? CHART_LAYOUT_BASE.top,
          right: (prior.right ?? CHART_LAYOUT_BASE.right) + gap,
          bottom: prior.bottom ?? CHART_LAYOUT_BASE.bottom,
          left: (prior.left ?? CHART_LAYOUT_BASE.left) + gap,
        },
      };
      const x = chart.options.scales?.x;
      if (x && typeof x === "object") (x as { offset?: boolean }).offset = true;
    },
  };
}

/** Solid average line with a short label at the right end, plus dashed rules for a one-point chart. */
function chartGuides(input: {
  average: number | null;
  averageLabel: string | null;
  averageColor: string;
  rules: Array<{ value: number | null; color: string; dash: number[]; width: number }>;
}): Plugin {
  const rules = input.rules.flatMap((rule) => (rule.value == null ? [] : [rule]));
  return {
    id: "chartGuides",
    afterDatasetsDraw(chart) {
      const yScale = chart.scales.y;
      const { ctx, chartArea } = chart;
      if (!yScale || !chartArea) return;
      const drawRule = (value: number, color: string, dash: number[], width: number, x2: number) => {
        const y = yScale.getPixelForValue(value);
        if (!Number.isFinite(y) || y < chartArea.top - 1 || y > chartArea.bottom + 1) return;
        ctx.save();
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.setLineDash(dash);
        ctx.beginPath();
        ctx.moveTo(chartArea.left, y);
        ctx.lineTo(x2, y);
        ctx.stroke();
        ctx.restore();
      };
      for (const rule of rules) {
        if (rule.value == null) continue;
        drawRule(rule.value, rule.color, rule.dash, rule.width, chartArea.right);
      }
      if (input.average == null || !input.averageLabel) return;
      const y = yScale.getPixelForValue(input.average);
      if (!Number.isFinite(y)) return;
      ctx.save();
      ctx.font = '600 10px -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif';
      ctx.fillStyle = input.averageColor;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      const textY = Math.min(Math.max(y, chartArea.top + 6), chartArea.bottom - 6);
      drawRule(input.average, input.averageColor, [], 1.5, chartArea.right);
      ctx.fillText(input.averageLabel, chartArea.right + 6, textY);
      ctx.restore();
    },
  };
}

export function useDietCharts(model: DietChartModel): DietChartRefs {
  const weightCanvas = useRef<HTMLCanvasElement>(null);
  const deficitCanvas = useRef<HTMLCanvasElement>(null);
  const caloriesCanvas = useRef<HTMLCanvasElement>(null);
  const proteinCanvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let disposed = false;
    let release = () => {};
    void (chartLibrary ?? import("chart.js")).then((charts) => {
      if (disposed) return;
      const {
        Chart,
        BarController,
        BarElement,
        CategoryScale,
        Filler,
        Legend,
        LineController,
        LineElement,
        LinearScale,
        PointElement,
        Tooltip,
      } = charts;
      Chart.register(
        BarController,
        BarElement,
        CategoryScale,
        Filler,
        Legend,
        LineController,
        LineElement,
        LinearScale,
        PointElement,
        Tooltip,
      );
      const ink = cssVar("--ink", "#1c1b19");
      const muted = cssVar("--muted", "#6b6964");
      const accent = cssVar("--accent", "#2c6e5a");
      const weightColor = cssVar("--weight", accent);
      const whoop = cssVar("--whoop", "#5c6e8a");
      const eaten = cssVar("--eaten", "#6b3fa0");
      const proteinColor = cssVar("--protein", "#b8861f");
      const fibreColor = cssVar("--fibre", "#6b8a3d");
      const fixedColor = cssVar("--fixed", "#c16a2d");
      const maint = cssVar("--maint", "#8a1868");
      const barUnder = cssVar("--bar-under", "#bed6c8");
      const barOver = cssVar("--bar-over", "#e5bdb8");
      const barMissing = cssVar("--bar-missing", "#d4d1cb");
      const guide = cssVar("--guide", muted);
      const guideLine = hexAlpha(guide, 0.55);
      const goalLine = hexAlpha(guide, 0.7);
      const labels = model.labels;
      const series = (values: unknown[]) => values.map(chartPoint);
      const count = labels.length;
      const condensed = model.condensed;
      const scrollable = !condensed && count > CHART_VISIBLE_DAYS;
      const single = count < 2;
      const proteinStat = formatProteinPerDay(model.averages.proteinPerDay);
      const edgeGap = xEdgeGapPlugin(count);
      const burnBars = splitBurnBars(series(model.kcal), series(model.whoopKcal));
      const weightOpts = baseOpts("kg");
      const weightBounds = weightYBounds([...model.weightKg, ...model.weightAvg7, model.goalWeightKg]);
      const deficitOpts = baseOpts("kcal", true);

      Chart.defaults.font.family =
        '-apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif';
      Chart.defaults.font.size = 11;
      Chart.defaults.color = muted;
      Chart.defaults.borderColor = cssVar("--line", "#e4e0d8");
      Chart.defaults.plugins.legend.labels.boxWidth = 10;
      Chart.defaults.plugins.legend.labels.boxHeight = 10;
      Chart.defaults.plugins.legend.labels.padding = 12;
      Chart.defaults.elements.point.hitRadius = 8;

      const guideLineDataset = (label: string, value: number) =>
        ({
          type: "line" as const,
          label,
          data: labels.map(() => value),
          borderColor: guideLine,
          backgroundColor: guideLine,
          borderWidth: 1,
          pointRadius: 0,
          pointHoverRadius: 0,
          pointStyle: "line" as const,
          fill: false,
          order: 2,
        }) as ChartDataset;
      const solidRule = (
        value: number,
      ): Plugin =>
        chartGuides({
          average: null,
          averageLabel: null,
          averageColor: guideLine,
          rules: [{ value, color: guideLine, dash: [], width: 1 }],
        });

      const seriesLegend = (rank: Record<string, number>, hidden: ReadonlySet<string> = new Set()) => ({
        display: true,
        position: "bottom" as const,
        labels: {
          color: ink,
          usePointStyle: true,
          boxWidth: 12,
          boxHeight: 8,
          padding: 12,
          font: { size: 11 },
          filter(item: { text: string }) {
            return !hidden.has(item.text);
          },
          sort(a: { text: string }, b: { text: string }) {
            return (rank[a.text] ?? 50) - (rank[b.text] ?? 50);
          },
        },
      });
      const configs: ChartConfiguration[] = [
        {
            type: "line",
            data: {
              labels,
              datasets: [
                ...(!condensed
                  ? [
                      {
                        label: "Daily",
                        data: series(model.weightKg),
                        borderColor: "transparent",
                        backgroundColor: hexAlpha(ink, 0.35),
                        pointRadius: 4,
                        pointHoverRadius: 5,
                        pointBorderWidth: 0,
                        showLine: false,
                        order: 2,
                      },
                    ]
                  : []),
                {
                  label: "7-day avg",
                  data: series(model.weightAvg7),
                  borderColor: weightColor,
                  backgroundColor: weightColor,
                  borderWidth: 2.6,
                  pointRadius: 3,
                  pointHoverRadius: 4,
                  pointBorderColor: weightColor,
                  pointBackgroundColor: weightColor,
                  tension: 0.25,
                  spanGaps: true,
                  order: 1,
                },
                {
                  label: `Goal ${model.goalWeightKg} kg`,
                  data: labels.map(() => model.goalWeightKg),
                  borderColor: goalLine,
                  backgroundColor: goalLine,
                  borderWidth: 1,
                  pointRadius: 0,
                  fill: false,
                  order: 3,
                },
              ],
            },
            options: {
              ...weightOpts,
              animation: scrollable ? { duration: 220 } : false,
              plugins: {
                ...weightOpts.plugins,
                legend: {
                  display: true,
                  position: "bottom" as const,
                  labels: { usePointStyle: false, boxWidth: 10, boxHeight: 10, padding: 12 },
                },
              },
              scales: {
                ...weightOpts.scales,
                y: {
                  ...weightOpts.scales.y,
                  min: weightBounds.min,
                  max: weightBounds.max,
                  ticks: {
                    ...weightOpts.scales.y.ticks,
                    stepSize: 5,
                    autoSkip: false,
                    maxTicksLimit: 12,
                    callback: (value: string | number) => formatAxisTick(value),
                  },
                },
              },
            },
            plugins: [edgeGap, ...(single ? [solidRule(model.goalWeightKg)] : []), selectedBand(model.highlightIndex, accent)],
        },
        {
            type: "line",
            data: {
              labels,
              datasets: [
                {
                  ...equalDeficitLine("WHOOP burn", whoop, series(model.deficitWhoop), 2.4, 3),
                  yAxisID: "yWhoop",
                },
                equalDeficitLine(fixedChartLabel(), fixedColor, series(model.deficitFixed), 2.4, 2),
                equalDeficitLine("Daily estimate", maint, series(model.deficitDaily), 1.9, 1),
              ],
            },
            options: {
              ...deficitOpts,
              animation: scrollable ? { duration: 220 } : false,
              plugins: {
                legend: {
                  display: true,
                  position: "bottom" as const,
                  labels: {
                    color: ink,
                    usePointStyle: true,
                    pointStyle: "circle" as const,
                    boxWidth: 7,
                    boxHeight: 7,
                    padding: 16,
                    font: { size: 12 },
                    sort(a: { text: string }, b: { text: string }) {
                      const rank: Record<string, number> = {
                        "WHOOP burn": 0,
                        [fixedChartLabel()]: 1,
                        "Daily estimate": 2,
                      };
                      return (rank[a.text] ?? 9) - (rank[b.text] ?? 9);
                    },
                  },
                },
                tooltip: chartHoverTooltip("kcal"),
              },
              scales: {
                ...deficitOpts.scales,
                y: {
                  ...deficitOpts.scales.y,
                  min: 0,
                  max: 20000,
                  ticks: {
                    ...deficitOpts.scales.y.ticks,
                    stepSize: 5000,
                    autoSkip: false,
                    color: muted,
                    callback: (value: string | number) => formatAxisTick(value),
                  },
                  title: { display: true, text: "kcal", color: muted },
                },
                yWhoop: {
                  position: "right" as const,
                  min: 0,
                  max: 5000,
                  grid: { drawOnChartArea: false, drawTicks: false },
                  ticks: {
                    padding: 6,
                    maxRotation: 0 as const,
                    autoSkip: false,
                    stepSize: 1250,
                    color: whoop,
                    callback: (value: string | number) => formatAxisTick(value),
                  },
                  border: { display: false },
                  title: { display: true, text: "kcal", color: whoop },
                },
              },
            },
            plugins: [edgeGap, selectedBand(model.highlightIndex, accent)],
        },
        {
            type: "bar",
            data: {
              labels,
              datasets: [
                ...(!condensed
                  ? [
                      {
                        type: "bar",
                        label: "Under",
                        data: burnBars.under,
                        backgroundColor: barUnder,
                        borderWidth: 0,
                        borderRadius: 3,
                        grouped: false,
                        order: 5,
                        pointStyle: "rect",
                      } as ChartDataset,
                      {
                        type: "bar",
                        label: "Over",
                        data: burnBars.over,
                        backgroundColor: barOver,
                        borderWidth: 0,
                        borderRadius: 3,
                        grouped: false,
                        order: 5,
                        pointStyle: "rect",
                      } as ChartDataset,
                      {
                        type: "bar",
                        label: "No WHOOP",
                        data: burnBars.missing,
                        backgroundColor: barMissing,
                        borderWidth: 0,
                        borderRadius: 3,
                        grouped: false,
                        order: 5,
                        pointStyle: "rect",
                      } as ChartDataset,
                    ]
                  : []),
                {
                  type: "line",
                  label: "WHOOP burn",
                  data: series(model.whoopKcal),
                  borderColor: whoop,
                  backgroundColor: whoop,
                  borderWidth: 2.4,
                  pointRadius: condensed ? 0 : 3,
                  pointHoverRadius: 4,
                  pointBorderWidth: 1,
                  pointBorderColor: whoop,
                  pointBackgroundColor: whoop,
                  tension: 0.2,
                  spanGaps: true,
                  order: 2,
                  pointStyle: "line",
                },
                ...(model.averages.kcalLine != null
                  ? [
                      {
                        type: "line",
                        label: "Avg eaten",
                        data: labels.map(() => model.averages.kcalLine),
                        borderColor: eaten,
                        backgroundColor: eaten,
                        borderWidth: 2,
                        pointRadius: 0,
                        pointHoverRadius: 0,
                        tension: 0,
                        spanGaps: true,
                        order: 1,
                        pointStyle: "line",
                      } as ChartDataset,
                    ]
                  : []),
              ],
            },
            options: {
              ...baseOpts("kcal", true),
              animation: scrollable ? { duration: 220 } : false,
              plugins: {
                legend: seriesLegend(
                  {
                    Under: 0,
                    Over: 1,
                    "WHOOP burn": 2,
                    "Avg eaten": 3,
                  },
                  new Set(["No WHOOP"]),
                ),
                tooltip: chartHoverTooltip("kcal"),
              },
            },
            plugins: [edgeGap, selectedBand(model.highlightIndex, accent)],
        },
        {
            type: "bar",
            data: {
              labels,
              datasets: [
                ...(!condensed
                  ? [
                      {
                        type: "bar",
                        label: "Protein",
                        data: series(model.proteinG),
                        backgroundColor: proteinColor,
                        borderWidth: 0,
                        borderRadius: 3,
                        order: 4,
                        yAxisID: "y",
                        pointStyle: "rect",
                      } as ChartDataset,
                      {
                        type: "bar",
                        label: "Fibre",
                        data: series(model.fibreG),
                        backgroundColor: fibreColor,
                        borderWidth: 0,
                        borderRadius: 3,
                        order: 4,
                        yAxisID: "yFibre",
                        pointStyle: "rect",
                      } as ChartDataset,
                    ]
                  : []),
                ...(model.averages.proteinLine != null
                  ? [guideLineDataset("Average", model.averages.proteinLine)]
                  : []),
                guideLineDataset(
                  `${model.targets.protein_g.toLocaleString("en-AU")} g`,
                  model.targets.protein_g,
                ),
              ],
            },
            options: {
              ...(() => {
                const proteinOpts = targetScale(
                  "g",
                  model.targets.protein_g,
                  [...model.proteinG, model.averages.proteinLine],
                  false,
                  proteinAxis,
                );
                const fibreBounds = yBoundsForValues(series(model.fibreG), { beginAtZero: true });
                const fibreMax = fibreBounds?.max ?? 40;
                return {
                  ...proteinOpts,
                  scales: {
                    ...proteinOpts.scales,
                    yFibre: {
                      position: "right" as const,
                      min: 0,
                      max: fibreMax,
                      grid: { drawOnChartArea: false, drawTicks: false },
                      ticks: {
                        padding: 6,
                        maxRotation: 0 as const,
                        autoSkip: true,
                        maxTicksLimit: 6,
                        color: fibreColor,
                        callback(value: string | number) {
                          const number = Number(value);
                          if (!Number.isFinite(number)) return "";
                          return Math.round(number).toLocaleString("en-AU");
                        },
                      },
                      border: { display: false },
                      title: { display: true, text: "g", color: fibreColor },
                    },
                  },
                };
              })(),
              animation: scrollable ? { duration: 220 } : false,
              plugins: {
                legend: seriesLegend({
                  Protein: 0,
                  Fibre: 1,
                  Average: 2,
                  [`${model.targets.protein_g.toLocaleString("en-AU")} g`]: 3,
                }),
                tooltip: chartHoverTooltip("g", proteinStat),
              },
            },
            plugins: [edgeGap, ...(single ? [solidRule(model.targets.protein_g)] : [])],
        },
      ];

      const scrollCleanups: Array<() => void> = [];
      const windowAxes = scrollable ? dietWindowAxes(model) : [];
      const opening = latestChartWindow(count, CHART_VISIBLE_DAYS);

      const canvases = [weightCanvas, deficitCanvas, caloriesCanvas, proteinCanvas].map(
        (slot) => slot.current,
      );
      if (canvases.some((canvas) => canvas == null)) return;

      // iOS Safari keeps several full-resolution canvases and then throws the
      // bitmaps away. Cap the backing store so a phone is less likely to do that.
      const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
      const created: Chart[] = [];
      canvases.forEach((canvas, index) => {
        const node = canvas as HTMLCanvasElement;
        try {
          // Chart.js otherwise forces border-box, and Safari then collapses the bitmap.
          node.style.boxSizing = "content-box";
          const config = configs[index];
          const options = {
            ...config.options,
            responsive: false,
            devicePixelRatio: pixelRatio,
          };
          const axes = windowAxes[index];
          if (axes) applyChartWindow(options.scales, opening, axes, count);
          const chart = new Chart(node, {
            ...config,
            options,
          });
          if (axes) bindChartRange(chart, axes, scrollCleanups);
          created.push(chart);
        } catch (error) {
          console.error("Chart failed to start:", node.getAttribute("aria-label"), error);
        }
      });

      // Resize only when the tile has a real size. A 0×0 pass locks in a blank canvas.
      // force redraws even when the size is unchanged, which is what iOS needs after
      // it discards the bitmap (background tab, bfcache) without changing layout.
      const paint = (force = false) => {
        let waiting = false;
        for (const chart of created) {
          try {
            const parent = chart.canvas.parentElement;
            const width = Math.floor(parent?.clientWidth ?? 0);
            const height = Math.floor(parent?.clientHeight ?? 0);
            if (width < 2 || height < 2) {
              waiting = true;
              continue;
            }
            const sameSize =
              Math.abs(chart.width - width) < 1 && Math.abs(chart.height - height) < 1;
            if (!force && sameSize) continue;
            (chart as Chart & { currentDevicePixelRatio?: number }).currentDevicePixelRatio = 0;
            chart.resize(width, height);
          } catch (error) {
            console.error("Chart redraw failed:", chart.canvas.getAttribute("aria-label"), error);
          }
        }
        return waiting;
      };

      let frames = 0;
      let raf = 0;
      const tick = () => {
        if (!paint(false) || frames >= 20) return;
        frames += 1;
        raf = requestAnimationFrame(tick);
      };
      tick();

      const redraw = () => {
        paint(true);
      };
      const onVisible = () => {
        if (document.visibilityState === "visible") redraw();
      };
      const observer = new ResizeObserver(() => {
        paint(false);
      });
      const paintedOnScreen = new WeakSet<HTMLCanvasElement>();
      const seen = new IntersectionObserver((entries) => {
        let due = false;
        for (const entry of entries) {
          if (!entry.isIntersecting || !(entry.target instanceof HTMLCanvasElement)) continue;
          if (paintedOnScreen.has(entry.target)) continue;
          paintedOnScreen.add(entry.target);
          due = true;
        }
        if (due) redraw();
      });
      for (const chart of created) {
        if (chart.canvas.parentElement) observer.observe(chart.canvas.parentElement);
        seen.observe(chart.canvas);
      }
      // A hidden tab is display:none, so its canvas is 0×0 until the tab is shown.
      // Reuse the same non-zero-size redraw; a second frame covers a late layout.
      let tabFrame = 0;
      const onTab = () => {
        redraw();
        cancelAnimationFrame(tabFrame);
        tabFrame = requestAnimationFrame(() => redraw());
      };
      document.addEventListener("visibilitychange", onVisible);
      window.addEventListener("pageshow", redraw);
      window.addEventListener("orientationchange", redraw);
      document.addEventListener(DASHBOARD_TAB_EVENT, onTab);

      let stopped = false;
      release = () => {
        if (stopped) return;
        stopped = true;
        cancelAnimationFrame(raf);
        cancelAnimationFrame(tabFrame);
        observer.disconnect();
        seen.disconnect();
        document.removeEventListener("visibilitychange", onVisible);
        window.removeEventListener("pageshow", redraw);
        window.removeEventListener("orientationchange", redraw);
        document.removeEventListener(DASHBOARD_TAB_EVENT, onTab);
        for (const fn of scrollCleanups) fn();
        for (const chart of created) chart.destroy();
      };
      if (disposed) release();
    });
    return () => {
      disposed = true;
      release();
    };
  }, [model]);

  return {
    weight: weightCanvas,
    deficit: deficitCanvas,
    calories: caloriesCanvas,
    protein: proteinCanvas,
  };
}

type MutableScale = {
  min?: number;
  max?: number;
  ticks?: { stepSize?: number };
};

type AxisFit = {
  id: string;
  series: Array<Array<number | null | undefined>>;
  beginAtZero?: boolean;
  referenceLines?: number[];
};

/** Wider than the dashboard's 800px mobile layout. */
const CHART_DESKTOP_MQ = "(min-width: 801px)";

function scaleRecord(scales: unknown): Record<string, MutableScale> | null {
  if (!scales || typeof scales !== "object") return null;
  return scales as Record<string, MutableScale>;
}

function applyChartWindow(
  scales: unknown,
  win: ChartIndexWindow,
  axes: AxisFit[],
  labelCount: number,
) {
  const map = scaleRecord(scales);
  if (!map || win.end < win.start) return;
  const x = map.x;
  if (x) {
    const padded = chartWindowIndices(win.start, win.end, labelCount);
    x.min = padded.start;
    x.max = padded.end;
  }
  for (const axis of axes) {
    const scale = map[axis.id];
    if (!scale) continue;
    const bounds = yBoundsForValues(valuesInWindow(axis.series, win), {
      beginAtZero: axis.beginAtZero,
      referenceLines: axis.referenceLines,
    });
    if (!bounds) continue;
    const nice = niceAxisBounds(bounds.min, bounds.max, axis.beginAtZero === true);
    scale.min = nice.min;
    scale.max = nice.max;
    if (!scale.ticks) scale.ticks = {};
    scale.ticks.stepSize = nice.step;
  }
}

function dietWindowAxes(model: DietChartModel): AxisFit[][] {
  const kcalRef = model.averages.kcalLine;
  const proteinRef = model.averages.proteinLine;
  return [
    [{ id: "y", series: [model.weightKg, model.weightAvg7], referenceLines: [model.goalWeightKg] }],
    [
      { id: "y", series: [model.deficitFixed, model.deficitDaily] },
      { id: "yWhoop", series: [model.deficitWhoop] },
    ],
    [
      {
        id: "y",
        series: [model.kcal, model.whoopKcal],
        beginAtZero: true,
        referenceLines: kcalRef == null ? [] : [kcalRef],
      },
    ],
    [
      {
        id: "y",
        series: [model.proteinG],
        beginAtZero: true,
        referenceLines: [model.targets.protein_g, ...(proteinRef == null ? [] : [proteinRef])],
      },
      { id: "yFibre", series: [model.fibreG], beginAtZero: true },
    ],
  ];
}

function chartDesktop(): boolean {
  return window.matchMedia(CHART_DESKTOP_MQ).matches;
}

function bindChartRange(chart: Chart, axes: AxisFit[], release: Array<() => void>) {
  const count = chart.data.labels?.length ?? 0;
  if (count <= CHART_VISIBLE_DAYS) return;
  const plot = chart.canvas.closest(".chart-plot");
  const range = plot?.querySelector(".chart-range");
  const thumb = range?.querySelector(".chart-range-thumb");
  if (!(range instanceof HTMLElement) || !(thumb instanceof HTMLElement)) return;
  const maxStart = latestChartWindow(count, CHART_VISIBLE_DAYS).start;

  const place = (start: number) => {
    const width = range.clientWidth;
    if (width < 8) return;
    const natural = width * (Math.min(CHART_VISIBLE_DAYS, count) / count);
    const thumbWidth = Math.max(18, Math.min(width, natural));
    const travel = Math.max(1, width - thumbWidth);
    const ratio = maxStart === 0 ? 1 : start / maxStart;
    thumb.style.width = `${thumbWidth}px`;
    thumb.style.right = "auto";
    thumb.style.left = `${ratio * travel}px`;
  };

  const publish = (requested: number, drag: boolean) => {
    const stored = chartIndexWindow(count, requested, CHART_VISIBLE_DAYS);
    range.dataset.start = String(stored.start);
    range.setAttribute("aria-valuenow", String(stored.start));
    const labels = chart.data.labels ?? [];
    const from = labels[stored.start];
    const to = labels[stored.end];
    if (from != null && to != null) range.setAttribute("aria-valuetext", `${from} to ${to}`);
    const win = chartDesktop() ? stored : latestChartWindow(count, CHART_VISIBLE_DAYS);
    if (chartDesktop()) place(stored.start);
    applyChartWindow(chart.config.options?.scales, win, axes, count);
    chart.update(drag ? "none" : undefined);
  };

  place(maxStart);

  let drag: { id: number; x: number; start: number } | null = null;

  const travel = () => {
    const width = range.clientWidth;
    const thumbWidth = thumb.getBoundingClientRect().width || 18;
    return Math.max(1, width - thumbWidth);
  };

  const onDown = (event: PointerEvent) => {
    if (!chartDesktop() || event.button !== 0) return;
    event.preventDefault();
    range.setPointerCapture(event.pointerId);
    const current = Number(range.dataset.start ?? maxStart);
    const thumbRect = thumb.getBoundingClientRect();
    const onThumb = event.clientX >= thumbRect.left && event.clientX <= thumbRect.right;
    let origin = current;
    if (!onThumb) {
      const rect = range.getBoundingClientRect();
      const x = event.clientX - rect.left - thumbRect.width / 2;
      const ratio = Math.min(1, Math.max(0, x / travel()));
      origin = ratio * maxStart;
      publish(origin, true);
    }
    drag = { id: event.pointerId, x: event.clientX, start: origin };
  };

  const onMove = (event: PointerEvent) => {
    if (!drag || drag.id !== event.pointerId) return;
    const delta = ((event.clientX - drag.x) / travel()) * maxStart;
    publish(drag.start + delta, true);
  };

  const onUp = (event: PointerEvent) => {
    if (!drag || drag.id !== event.pointerId) return;
    drag = null;
  };

  const onKey = (event: KeyboardEvent) => {
    if (!chartDesktop()) return;
    const current = Number(range.dataset.start ?? maxStart);
    let next = current;
    if (event.key === "ArrowLeft" || event.key === "ArrowDown") next = current - 1;
    else if (event.key === "ArrowRight" || event.key === "ArrowUp") next = current + 1;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = maxStart;
    else if (event.key === "PageUp") next = current - 7;
    else if (event.key === "PageDown") next = current + 7;
    else return;
    event.preventDefault();
    publish(next, false);
  };

  const mq = window.matchMedia(CHART_DESKTOP_MQ);
  const onMq = () => publish(Number(range.dataset.start ?? maxStart), false);
  const resize = new ResizeObserver(() => {
    const stored = Number(range.dataset.start ?? maxStart);
    if (chartDesktop()) place(chartIndexWindow(count, stored, CHART_VISIBLE_DAYS).start);
  });
  resize.observe(range);
  range.addEventListener("pointerdown", onDown);
  range.addEventListener("pointermove", onMove);
  range.addEventListener("pointerup", onUp);
  range.addEventListener("pointercancel", onUp);
  range.addEventListener("keydown", onKey);
  mq.addEventListener("change", onMq);
  release.push(() => {
    resize.disconnect();
    range.removeEventListener("pointerdown", onDown);
    range.removeEventListener("pointermove", onMove);
    range.removeEventListener("pointerup", onUp);
    range.removeEventListener("pointercancel", onUp);
    range.removeEventListener("keydown", onKey);
    mq.removeEventListener("change", onMq);
  });
}

export function ScrollableChartWrap({
  condensed,
  pointCount,
  children,
}: {
  condensed: boolean;
  pointCount: number;
  children: React.ReactNode;
}) {
  const scrollable = !condensed && pointCount > CHART_VISIBLE_DAYS;
  const maxStart = Math.max(0, pointCount - CHART_VISIBLE_DAYS);
  const thumbPct = scrollable ? (CHART_VISIBLE_DAYS / pointCount) * 100 : 100;
  return (
    <div className="chart-plot">
      {children}
      {scrollable ? (
        <div
          className="chart-range"
          role="slider"
          tabIndex={0}
          aria-orientation="horizontal"
          aria-label="Chart days"
          aria-valuemin={0}
          aria-valuemax={maxStart}
          aria-valuenow={maxStart}
          data-start={String(maxStart)}
        >
          <span className="chart-range-thumb" style={{ width: `${thumbPct}%` }} />
        </div>
      ) : null}
    </div>
  );
}

export function WeightChartTile({
  canvasRef,
  model,
}: {
  canvasRef: RefObject<HTMLCanvasElement | null>;
  model: DietChartModel;
}) {
  return (
    <section className="card chart-tile" data-tab-group="diet" data-tile="weight">
      <h2>Weight</h2>
      <ScrollableChartWrap condensed={model.condensed} pointCount={model.labels.length}>
        <div className="chart-wrap">
          <canvas ref={canvasRef} aria-label="Weight chart" />
        </div>
      </ScrollableChartWrap>
      <p className="note">
        {model.condensed
          ? `7-day average across the log. The solid guide is ${model.goalWeightKg} kg.`
          : `Faint dots are daily weigh-ins. The bold line is the 7-day average; the solid guide is ${model.goalWeightKg} kg.`}
      </p>
    </section>
  );
}

export function CaloriesChartTile({
  canvasRef,
  model,
}: {
  canvasRef: RefObject<HTMLCanvasElement | null>;
  model: DietChartModel;
}) {
  const avg = model.averages.kcalLine ?? model.averages.kcalPerDay;
  const avgRounded = avg == null ? null : Math.round(avg);
  return (
    <section className="card chart-tile" data-tab-group="diet" data-tile="burn">
      <h2>Calories vs WHOOP burn</h2>
      <p className="chart-kicker">
        <span className="deficit-swatch" data-series="eaten" aria-hidden="true" />
        Avg eaten
      </p>
      <p className="chart-figure">{avgRounded == null ? "—" : `${formatNumber(avgRounded)} kcal/day`}</p>
      <ScrollableChartWrap condensed={model.condensed} pointCount={model.labels.length}>
        <div className="chart-wrap">
          <canvas ref={canvasRef} aria-label="Calories versus WHOOP burn chart" />
        </div>
      </ScrollableChartWrap>
      <p className="note">Food vs closed-day WHOOP burn. Green under, red over. Today is in progress.</p>
    </section>
  );
}

export function DeficitChartTile({
  canvasRef,
  data,
  model,
}: {
  canvasRef: RefObject<HTMLCanvasElement | null>;
  data: DietDashboardView;
  model: DietChartModel;
}) {
  const kcalPerKg = data.kcal_per_kg.toLocaleString("en-AU");
  const perKg = data.kcal_per_kg > 0 ? data.kcal_per_kg : 7700;
  const fixedKcal = lastFinite(model.deficitFixed);
  const dailyKcal = lastFinite(model.deficitDaily);
  return (
    <section className="card chart-tile" data-tab-group="diet" data-tile="deficit">
      <h2>Cumulative deficit</h2>
      <div className="deficit-stats-wrap">
        <div className="deficit-stats">
          <div className="deficit-stat">
            <div className="deficit-stat-label">
              <span className="deficit-swatch" data-series="whoop" aria-hidden="true" />
              WHOOP burn
            </div>
            <div className="big">{formatNumber(Math.round(data.cumulative_deficit_kcal))} kcal</div>
            <div className="deficit-kg">≈ {formatNumber(data.expected_kg_lost, 2)} kg</div>
          </div>
          <div className="deficit-stat">
            <div className="deficit-stat-label">
              <span className="deficit-swatch" data-series="fixed" aria-hidden="true" />
              {fixedChartLabel()}
            </div>
            <div className="big">{formatNumber(Math.round(fixedKcal))} kcal</div>
            <div className="deficit-kg">≈ {formatNumber(fixedKcal / perKg, 2)} kg</div>
          </div>
          <div className="deficit-stat">
            <div className="deficit-stat-label">
              <span className="deficit-swatch" data-series="daily" aria-hidden="true" />
              Daily estimate
            </div>
            <div className="big">{formatNumber(Math.round(dailyKcal))} kcal</div>
            <div className="deficit-kg">≈ {formatNumber(dailyKcal / perKg, 2)} kg</div>
          </div>
        </div>
      </div>
      <ScrollableChartWrap condensed={model.condensed} pointCount={model.labels.length}>
        <div className="chart-wrap">
          <canvas
            ref={canvasRef}
            aria-label={`Cumulative deficit chart comparing WHOOP burn with ${fixedChartLabel()} and Daily estimate`}
          />
        </div>
      </ScrollableChartWrap>
      <p className="note">
        WHOOP uses the right axis. {fixedChartLabel()} and Daily estimate minus food, at {kcalPerKg} kcal/kg.
        {data.in_progress_label ? ` ${data.in_progress_label} isn’t counted yet.` : ""}
      </p>
    </section>
  );
}

export function ProteinChartTile({
  proteinRef,
  data,
  model,
}: {
  proteinRef: RefObject<HTMLCanvasElement | null>;
  data: DietDashboardView;
  model: DietChartModel;
  today: string;
  focusDate: string;
}) {
  const proteinDaily = data.targets.protein_g.toLocaleString("en-AU");
  const proteinAvg = model.averages.proteinPerDay;
  const fibreAvg = model.averages.fibrePerDay;
  const proteinRounded = proteinAvg == null ? null : Math.round(proteinAvg);
  const fibreRounded = fibreAvg == null ? null : Math.round(fibreAvg);
  return (
    <section className="card chart-tile" data-tab-group="diet" data-tile="protein">
      <h2>Protein &amp; fibre</h2>
      <p className="chart-kicker chart-kicker--dual">
        <span>
          <span className="deficit-swatch" data-series="protein" aria-hidden="true" />
          Avg protein
        </span>
        <span>
          <span className="deficit-swatch" data-series="fibre" aria-hidden="true" />
          Avg fibre
        </span>
      </p>
      <p className="chart-figure chart-figure--dual">
        <span>{proteinRounded == null ? "—" : `${formatNumber(proteinRounded)} g/day`}</span>
        <span>{fibreRounded == null ? "—" : `${formatNumber(fibreRounded)} g/day`}</span>
      </p>
      <p className="chart-sub">Protein target {proteinDaily} g</p>
      <ScrollableChartWrap condensed={model.condensed} pointCount={model.labels.length}>
        <div className="chart-wrap">
          <canvas ref={proteinRef} aria-label="Protein and fibre chart" />
        </div>
      </ScrollableChartWrap>
      <p className="note">
        {model.condensed
          ? `Average protein vs the ${proteinDaily} g target. Fibre uses the right axis in the same green as today’s card.`
          : `Daily protein and fibre (right axis). Protein target is the solid guide.${model.openToday ? " Today is in progress." : ""}`}
      </p>
    </section>
  );
}

const TDEE_CHART_Y_MIN = 1600;
const TDEE_CHART_Y_MAX = 3200;
const BAND_PREFIX = "__maintenanceBand";

function round10(value: number): number {
  return Math.round(value / 10) * 10;
}

function isHiddenTdeeSeries(label: string): boolean {
  return label.startsWith(BAND_PREFIX);
}

export function ObservedTdeeTile({ data, today }: { data: DietDashboardView; today: string }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const days = useMemo(
    () =>
      data.days.map((day) => ({
        date: day.date,
        weight_kg: day.weight_kg,
        whoop_burn_kcal: day.whoop_burn_kcal,
        kcal: day.kcal,
        cycle_closed: day.cycle_closed,
        complete: day.complete,
        exercise_kcal: day.exercise_kcal,
      })),
    [data.days],
  );
  const observed = useMemo(
    () =>
      buildObservedTdeeModel({
        days,
        weights: data.weight_points,
        today,
        budgetKcal: data.targets.calories_kcal,
      }),
    [data.targets.calories_kcal, data.weight_points, days, today],
  );
  const maintenance = useMemo(
    () => maintenanceForCompletedDays({ days, weights: data.weight_points, today }),
    [data.weight_points, days, today],
  );
  const startDate = data.days[0]?.date ?? data.start_date;
  const series = useMemo(
    () =>
      data.days.map((day) => {
        const openToday = day.date === today && day.cycle_closed !== true && day.complete !== true;
        const stats = maintenance.get(day.date);
        const logDay = logDayNumber(startDate, day.date);
        const center = openToday ? null : blendedMaintenance(logDay, stats?.tdee ?? null);
        const half = openToday ? null : blendedBandHalfWidth(logDay, stats?.tdeeSe ?? null);
        return {
          date: day.date,
          label: formatShortDate(day.date),
          maintenance: center,
          lower: center != null && half != null ? center - half : null,
          upper: center != null && half != null ? center + half : null,
          eaten: openToday ? null : (stats?.eatenAvg ?? null),
          whoop: openToday ? null : (stats?.whoopAvg ?? null),
        };
      }),
    [data.days, maintenance, startDate, today],
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof window === "undefined") return;
    if (series.length === 0) return;
    let release: (() => void) | undefined;
    let disposed = false;
    const labels = series.map((point) => point.label);
    const dates = series.map((point) => point.date);
    const maintenanceLine = series.map((point) => chartPoint(point.maintenance));
    const bandLower = series.map((point) => chartPoint(point.lower));
    const bandUpper = series.map((point) => chartPoint(point.upper));
    const eatenAvg = series.map((point) => chartPoint(point.eaten));
    const whoopAvg = series.map((point) => chartPoint(point.whoop));

    void (chartLibrary ?? import("chart.js")).then((charts) => {
      if (disposed) return;
      const {
        Chart,
        CategoryScale,
        Filler,
        Legend,
        LineController,
        LineElement,
        LinearScale,
        PointElement,
        Tooltip,
      } = charts;
      Chart.register(
        CategoryScale,
        Filler,
        Legend,
        LineController,
        LineElement,
        LinearScale,
        PointElement,
        Tooltip,
      );
      const ink = cssVar("--ink", "#1c1b19");
      const maint = cssVar("--maint", "#8a1868");
      const whoop = cssVar("--whoop", "#5c6e8a");
      const eaten = cssVar("--eaten", "#6b3fa0");
      const muted = cssVar("--muted", "#6b6964");
      const line = cssVar("--line", "#e4e0d8");
      Chart.defaults.font.family =
        '-apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif';
      Chart.defaults.font.size = 11;
      Chart.defaults.color = muted;
      const hover = chartHoverTooltip("kcal", null, isHiddenTdeeSeries);
      const bandFill = hexAlpha(maint, 0.18);
      const lineStyle = (label: string, color: string, data: Array<number | null>) => ({
        type: "line" as const,
        label,
        data,
        borderColor: color,
        backgroundColor: color,
        borderWidth: 2.4,
        pointRadius: 0,
        pointHoverRadius: 4,
        pointBackgroundColor: color,
        tension: 0.25,
        spanGaps: false,
        order: 2,
        pointStyle: "line" as const,
      });
      const config: ChartConfiguration = {
        type: "line",
        data: {
          labels,
          datasets: [
            {
              type: "line",
              label: `${BAND_PREFIX}Lower`,
              data: bandLower,
              borderColor: "transparent",
              borderWidth: 0,
              pointRadius: 0,
              pointHoverRadius: 0,
              tension: 0.25,
              spanGaps: false,
              fill: false,
              order: 5,
            },
            {
              type: "line",
              label: `${BAND_PREFIX}Upper`,
              data: bandUpper,
              borderColor: "transparent",
              borderWidth: 0,
              pointRadius: 0,
              pointHoverRadius: 0,
              tension: 0.25,
              spanGaps: false,
              fill: "-1",
              backgroundColor: bandFill,
              order: 5,
            },
            lineStyle("Maintenance", maint, maintenanceLine),
            lineStyle("WHOOP avg", whoop, whoopAvg),
            lineStyle("Eaten avg", eaten, eatenAvg),
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          layout: { padding: { top: 8, right: 4, bottom: 0, left: 0 } },
          interaction: { mode: "index", intersect: false },
          plugins: {
            legend: {
              display: true,
              position: "bottom",
              labels: {
                color: ink,
                usePointStyle: true,
                boxWidth: 12,
                boxHeight: 8,
                padding: 12,
                font: { size: 11 },
                filter(item) {
                  return !isHiddenTdeeSeries(item.text);
                },
              },
            },
            tooltip: {
              ...hover,
              callbacks: {
                ...hover.callbacks,
                title(items) {
                  const index = items[0]?.dataIndex ?? -1;
                  const iso = dates[index];
                  return iso ? formatShortDate(iso) : "";
                },
              },
            },
          },
          scales: {
            x: {
              grid: { display: false },
              ticks: { color: muted, maxRotation: 0, autoSkip: true, maxTicksLimit: 6, font: { size: 11 } },
              border: { display: false },
            },
            y: {
              min: TDEE_CHART_Y_MIN,
              max: TDEE_CHART_Y_MAX,
              grid: { color: line, drawTicks: false },
              ticks: {
                color: muted,
                stepSize: 400,
                autoSkip: false,
                font: { size: 11 },
                callback: (value) => formatAxisTick(value),
              },
              border: { display: false },
            },
          },
        },
      };

      const tdeeAxes: AxisFit[] = [
        {
          id: "y",
          series: [maintenanceLine, bandLower, bandUpper, eatenAvg, whoopAvg],
        },
      ];
      const tdeeScrolls = labels.length > CHART_VISIBLE_DAYS;
      const tdeeCleanups: Array<() => void> = [];
      try {
        canvas.style.boxSizing = "content-box";
        const options = {
          ...config.options,
          responsive: false,
          animation: false as const,
          devicePixelRatio: Math.min(window.devicePixelRatio || 1, 2),
        };
        if (tdeeScrolls) {
          applyChartWindow(
            options.scales,
            latestChartWindow(labels.length, CHART_VISIBLE_DAYS),
            tdeeAxes,
            labels.length,
          );
        }
        const chart = new Chart(canvas, {
          ...config,
          options,
        });
        if (tdeeScrolls) bindChartRange(chart, tdeeAxes, tdeeCleanups);
        const paint = (force = false) => {
          const parent = chart.canvas.parentElement;
          const width = Math.floor(parent?.clientWidth ?? 0);
          const height = Math.floor(parent?.clientHeight ?? 0);
          if (width < 2 || height < 2) return true;
          const sameSize = Math.abs(chart.width - width) < 1 && Math.abs(chart.height - height) < 1;
          if (!force && sameSize) return false;
          (chart as Chart & { currentDevicePixelRatio?: number }).currentDevicePixelRatio = 0;
          chart.resize(width, height);
          return false;
        };
        paint(true);
        const observer = new ResizeObserver(() => paint(false));
        if (chart.canvas.parentElement) observer.observe(chart.canvas.parentElement);
        const onTab = () => paint(true);
        document.addEventListener(DASHBOARD_TAB_EVENT, onTab);
        release = () => {
          observer.disconnect();
          document.removeEventListener(DASHBOARD_TAB_EVENT, onTab);
          for (const fn of tdeeCleanups) fn();
          chart.destroy();
        };
      } catch (error) {
        console.error("Energy burn chart failed", error);
      }
      if (disposed) release?.();
    });

    return () => {
      disposed = true;
      release?.();
    };
  }, [series]);

  const latest = observed.latest;
  const logDay = latest ? logDayNumber(startDate, latest.date) : 0;
  const se = latest ? (maintenance.get(latest.date)?.tdeeSe ?? null) : null;
  const blended = latest ? blendedMaintenance(logDay, latest.tdee) : null;
  const half = latest ? blendedBandHalfWidth(logDay, se) : null;
  const rounded = blended == null ? null : round10(blended);
  const range = blended != null && half != null ? formatTdeeRange(blended - half, blended + half) : null;
  const eatenRounded = latest ? round10(latest.eatenAvg) : null;
  const lossDisplay = latest != null ? (Math.round(latest.lossKgPerWeek * 10) / 10).toFixed(1) : null;
  const workout = latest?.workoutKcal ?? 0;
  const base = rounded == null ? null : rounded - workout;
  const whoopRounded = latest?.whoopAvg != null ? round10(latest.whoopAvg) : null;
  const anchor = formatNumber(ANCHOR_TDEE_KCAL);
  const caption = latest
    ? `${TDEE_WINDOW_DAYS}-day estimate, blended from a ${anchor} start. ${
        whoopRounded != null ? `WHOOP ${formatNumber(whoopRounded)} · ` : ""
      }Base ${formatNumber(base ?? 0)} · Workouts ${formatNumber(workout)}. The band is 1 SD, scaled by the blend.`
    : `${TDEE_WINDOW_DAYS}-day estimate, blended from a ${anchor} start. The band is 1 SD, scaled by the blend.`;

  return (
    <section className="card chart-tile tdee-tile" data-tab-group="diet" data-tile="tdee">
      <h2>Energy burn</h2>
      <p className="chart-kicker">
        <span className="deficit-swatch" data-series="maint" aria-hidden="true" />
        Maintenance
      </p>
      <p className="chart-figure">
        {rounded == null ? "—" : `${formatNumber(rounded)} kcal/day`}
        {range ? <span className="tdee-hero-range"> (likely {range})</span> : null}
      </p>
      <p className="chart-sub">
        {latest && eatenRounded != null && lossDisplay != null
          ? `You average ${formatNumber(eatenRounded)} · about ${lossDisplay} kg/week`
          : "Your average intake and weight trend appear once enough data is in."}
      </p>
      <ScrollableChartWrap condensed={false} pointCount={series.length}>
        <div className="chart-wrap chart-wrap-tdee">
          <canvas ref={canvasRef} aria-label="Energy burn chart" />
        </div>
      </ScrollableChartWrap>
      <p className="note">{caption}</p>
    </section>
  );
}
