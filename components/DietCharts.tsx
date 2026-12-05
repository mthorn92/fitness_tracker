"use client";

import { useEffect, useMemo, useRef, type RefObject } from "react";
import { DASHBOARD_TAB_EVENT } from "@/components/dashboard-tab";
import type { Chart, ChartConfiguration, ChartDataset, Plugin, TooltipItem } from "chart.js";
import {
  CHART_VISIBLE_DAYS,
  formatKcalPerDay,
  formatProteinPerDay,
  type DietChartModel,
} from "@/lib/chart-range";
import { yBoundsForValues } from "@/lib/chart-visible-scale";
import { formatAverageLabel, proteinAxis, targetAxis } from "@/lib/chart-scale";
import { formatChartHoverValue, type ChartHoverUnit } from "@/lib/chart-tooltip";
import { fixedTdeeCumulativeForChartDays, fixedTdeeSeriesLabel } from "@/lib/deficit";
import { clampPercent, formatNumber, formatShortDate } from "@/lib/format";
import {
  buildObservedTdeeModel,
  formatTdeeRange,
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
function hatchPattern(color: string): CanvasPattern | string {
  const canvas = document.createElement("canvas");
  canvas.width = 8;
  canvas.height = 8;
  const ctx = canvas.getContext("2d");
  if (!ctx) return hexAlpha(color, 0.28);
  ctx.clearRect(0, 0, 8, 8);
  ctx.strokeStyle = color;
  ctx.globalAlpha = 0.5;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(0, 8);
  ctx.lineTo(8, 0);
  ctx.moveTo(-2, 2);
  ctx.lineTo(2, -2);
  ctx.moveTo(6, 10);
  ctx.lineTo(10, 6);
  ctx.stroke();
  return ctx.createPattern(canvas, "repeat") ?? hexAlpha(color, 0.28);
}

function barFill(color: string, inProgress: boolean[]): Array<string | CanvasPattern> {
  const solid = hexAlpha(color, 0.55);
  const pending = hatchPattern(color);
  return inProgress.map((flag) => (flag ? pending : solid));
}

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
function equalDeficitLine(label: string, color: string, data: Array<number | null>) {
  return {
    label,
    data,
    borderColor: color,
    backgroundColor: color,
    borderWidth: 2.4,
    pointRadius: 4,
    pointHoverRadius: 5,
    pointBackgroundColor: color,
    pointBorderColor: color,
    pointBorderWidth: 1.5,
    fill: false as const,
    tension: 0.2,
    spanGaps: false,
  };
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

function baseOpts(yTitle?: string, beginAtZero = false) {
  const muted = cssVar("--muted", "#6b6964");
  const line = cssVar("--line", "#e4e0d8");
  const ticks = { padding: 6, maxRotation: 0 as const, autoSkip: true, maxTicksLimit: 6 };
  const unit = hoverUnit(yTitle);
  return {
    responsive: true,
    maintainAspectRatio: false,
    layout: { padding: { top: 8, right: 4, bottom: 0, left: 0 } },
    interaction: { mode: "index" as const, intersect: false },
    plugins: {
      legend: { display: true, position: "bottom" as const },
      ...(unit ? { tooltip: chartHoverTooltip(unit) } : {}),
    },
    scales: {
      x: { grid: { display: false }, ticks, border: { display: false } },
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
      const x = scale.getPixelForTick(index);
      if (!Number.isFinite(x)) return;
      const step = labels > 1 ? Math.abs(scale.getPixelForTick(1) - scale.getPixelForTick(0)) : 28;
      const width = Math.max(12, Math.min(step * 0.72, area.width));
      const ctx = chart.ctx;
      ctx.save();
      ctx.fillStyle = hexAlpha(color, 0.08);
      ctx.fillRect(x - width / 2, area.top, width, area.bottom - area.top);
      ctx.restore();
    },
  };
}

function averageDataset(value: number | null, count: number): ChartDataset | null {
  if (value == null || count === 0) return null;
  return {
    type: "line",
    label: "Average",
    data: Array.from({ length: count }, () => value),
    borderWidth: 0,
    pointRadius: 0,
    pointHoverRadius: 0,
    fill: false,
    order: 0,
    spanGaps: true,
  } as ChartDataset;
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

function averageTooltip(stat: string | null, unit: ChartHoverUnit) {
  return chartHoverTooltip(unit, stat);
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
      const food = cssVar("--food", "#3b6d9a");
      const burn = cssVar("--burn", "#c16a2d");
      const avgColor = cssVar("--avg", "#6b3fa0");
      const labels = model.labels;
      const series = (values: unknown[]) => values.map(chartPoint);
      const count = labels.length;
      const condensed = model.condensed;
      const scrollable = !condensed && count > CHART_VISIBLE_DAYS;
      const single = count < 2;
      const kcalAverage = averageDataset(model.averages.kcalLine, count);
      const proteinAverage = averageDataset(model.averages.proteinLine, count);
      const kcalStat = formatKcalPerDay(model.averages.kcalPerDay);
      const proteinStat = formatProteinPerDay(model.averages.proteinPerDay);
      const kcalMark = formatAverageLabel("kcal", model.averages.kcalPerDay ?? Number.NaN);
      const proteinMark = formatAverageLabel("protein", model.averages.proteinPerDay ?? Number.NaN);
      const hideAverage = {
        filter(item: { text: string }) {
          return item.text !== "Average";
        },
      };
      const foodFill = barFill(food, model.inProgress);
      const proteinFill = barFill(accent, model.inProgress);

      Chart.defaults.font.family =
        '-apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif';
      Chart.defaults.font.size = 11;
      Chart.defaults.color = muted;
      Chart.defaults.borderColor = cssVar("--line", "#e4e0d8");
      Chart.defaults.plugins.legend.labels.boxWidth = 10;
      Chart.defaults.plugins.legend.labels.boxHeight = 10;
      Chart.defaults.plugins.legend.labels.padding = 12;
      Chart.defaults.elements.point.hitRadius = 8;

      const targetLine = (label: string, value: number) => ({
        type: "line" as const,
        label,
        data: labels.map(() => value),
        borderColor: muted,
        borderWidth: 1.25,
        borderDash: [5, 4],
        pointRadius: 0,
        order: 3,
      });
      const guidesFor = (
        average: number | null,
        averageLabel: string,
        rules: Array<{ value: number | null; color: string; dash: number[]; width: number }>,
      ) => [
        chartGuides({
          average,
          averageLabel: average == null ? null : averageLabel,
          averageColor: avgColor,
          rules: single ? rules : [],
        }),
      ];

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
                        showLine: false,
                        order: 2,
                      },
                    ]
                  : []),
                {
                  label: "7-day avg",
                  data: series(model.weightAvg7),
                  borderColor: accent,
                  backgroundColor: accent,
                  borderWidth: 2.6,
                  pointRadius: 3,
                  pointHoverRadius: 4,
                  tension: 0.25,
                  spanGaps: true,
                  order: 1,
                },
                {
                  label: `Goal ${model.goalWeightKg} kg`,
                  data: labels.map(() => model.goalWeightKg),
                  borderColor: muted,
                  borderWidth: 1.25,
                  borderDash: [5, 4],
                  pointRadius: 0,
                  fill: false,
                  order: 3,
                },
              ],
            },
            options: {
              ...baseOpts("kg"),
              animation: scrollable ? { duration: 220 } : false,
            },
            plugins: [
              ...(scrollable
                ? [
                    scrollWindowYScale(
                      "scrollYWeight",
                      count,
                      (from, to) => {
                        const slice: Array<number | null> = [];
                        for (let i = from; i <= to; i += 1) {
                          slice.push(model.weightKg[i], model.weightAvg7[i]);
                        }
                        return slice;
                      },
                      { referenceLines: [model.goalWeightKg] },
                    ),
                  ]
                : []),
              ...(single
                ? [
                    chartGuides({
                      average: null,
                      averageLabel: null,
                      averageColor: avgColor,
                      rules: [{ value: model.goalWeightKg, color: muted, dash: [5, 4], width: 1.25 }],
                    }),
                  ]
                : []),
              selectedBand(model.highlightIndex, accent),
            ],
        },
        {
            type: "line",
            data: {
              labels,
              datasets: [
                equalDeficitLine("WHOOP burn", accent, series(model.deficitWhoop)),
                equalDeficitLine(fixedTdeeSeriesLabel(), burn, series(model.deficitFixed)),
              ],
            },
            options: {
              ...baseOpts("kcal", true),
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
                  },
                },
                tooltip: chartHoverTooltip("kcal"),
              },
            },
            plugins: [
              ...(scrollable
                ? [
                    scrollWindowYScale(
                      "scrollYDeficit",
                      count,
                      (from, to) => {
                        const slice: Array<number | null> = [];
                        for (let i = from; i <= to; i += 1) {
                          slice.push(model.deficitWhoop[i], model.deficitFixed[i]);
                        }
                        return slice;
                      },
                      { beginAtZero: true },
                    ),
                  ]
                : []),
              selectedBand(model.highlightIndex, accent),
            ],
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
                        label: "Food",
                        data: series(model.kcal),
                        backgroundColor: foodFill,
                        borderColor: food,
                        borderWidth: model.inProgress.map((flag) => (flag ? 1 : 0)),
                        borderRadius: 3,
                        order: 2,
                      } as ChartDataset,
                    ]
                  : []),
                {
                  type: "line",
                  label: "WHOOP burn",
                  data: series(model.whoopKcal),
                  borderColor: burn,
                  backgroundColor: burn,
                  borderWidth: 2.2,
                  pointRadius: condensed ? 0 : 3,
                  tension: 0.2,
                  spanGaps: true,
                  order: 1,
                },
                targetLine(`${model.targets.calories_kcal.toLocaleString("en-AU")} target`, model.targets.calories_kcal),
                ...(kcalAverage ? [kcalAverage] : []),
              ],
            },
            options: {
              ...(scrollable
                ? baseOpts("kcal", true)
                : targetScale(
                    "kcal",
                    model.targets.calories_kcal,
                    [...model.kcal, ...model.whoopKcal, model.averages.kcalLine],
                    model.averages.kcalLine != null,
                  )),
              animation: scrollable ? { duration: 220 } : false,
              plugins: {
                legend: { display: true, position: "bottom" as const, labels: hideAverage },
                tooltip: averageTooltip(kcalStat, "kcal"),
              },
            },
            plugins: [
              ...(scrollable
                ? [
                    scrollWindowYScale("scrollYKcal", count, (from, to) => {
                      const slice: Array<number | null> = [];
                      for (let i = from; i <= to; i += 1) {
                        slice.push(model.kcal[i], model.whoopKcal[i]);
                      }
                      return slice;
                    }, { beginAtZero: true, referenceLines: [model.targets.calories_kcal] }),
                  ]
                : []),
              ...guidesFor(model.averages.kcalLine, kcalMark, [
                { value: model.targets.calories_kcal, color: muted, dash: [5, 4], width: 1.25 },
              ]),
              selectedBand(model.highlightIndex, accent),
            ],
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
                        backgroundColor: proteinFill,
                        borderColor: accent,
                        borderWidth: model.inProgress.map((flag) => (flag ? 1 : 0)),
                        borderRadius: 3,
                      } as ChartDataset,
                    ]
                  : []),
                targetLine(
                  `${model.targets.protein_g.toLocaleString("en-AU")} g`,
                  model.targets.protein_g,
                ),
                ...(proteinAverage ? [proteinAverage] : []),
              ],
            },
            options: {
              ...targetScale(
                "g",
                model.targets.protein_g,
                [...model.proteinG, model.averages.proteinLine],
                model.averages.proteinLine != null,
                proteinAxis,
                10,
                13,
              ),
              animation: scrollable ? { duration: 220 } : false,
              plugins: {
                legend: { display: true, position: "bottom" as const, labels: hideAverage },
                tooltip: averageTooltip(proteinStat, "g"),
              },
            },
            plugins: [
              ...(scrollable
                ? [
                    scrollWindowYScale("scrollYProtein", count, (from, to) => {
                      const slice: Array<number | null> = [];
                      for (let i = from; i <= to; i += 1) {
                        slice.push(model.proteinG[i]);
                      }
                      return slice;
                    }, { beginAtZero: true, referenceLines: [model.targets.protein_g] }),
                  ]
                : []),
              ...guidesFor(model.averages.proteinLine, proteinMark, [
                { value: model.targets.protein_g, color: muted, dash: [5, 4], width: 1.25 },
              ]),
            ],
        },
      ];

      const scrollCleanups: Array<() => void> = [];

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
          const chart = new Chart(node, {
            ...config,
            options: {
              ...config.options,
              responsive: false,
              devicePixelRatio: pixelRatio,
            },
          });
          if (scrollable) bindPlotScroll(chart, scrollCleanups);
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
            const viewport = chart.canvas.closest(".chart-plot-viewport");
            const width = Math.floor(parent?.clientWidth ?? 0);
            let height = Math.floor(parent?.clientHeight ?? 0);
            if (
              scrollable &&
              viewport instanceof HTMLElement &&
              viewport.clientHeight > height + 1
            ) {
              height = Math.floor(viewport.clientHeight);
            }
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
        const viewport = chart.canvas.closest(".chart-plot-viewport");
        if (viewport instanceof HTMLElement) observer.observe(viewport);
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

function PeriodAverage({ text }: { text: string | null }) {
  if (!text) return null;
  return <p className="chart-stat">{text}</p>;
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
  const viewportRef = useRef<HTMLDivElement>(null);
  const span = condensed ? 1 : Math.max(1, pointCount / CHART_VISIBLE_DAYS);

  useEffect(() => {
    if (condensed) return;
    const el = viewportRef.current;
    if (!el) return;
    const jump = () => {
      el.scrollLeft = Math.max(0, el.scrollWidth - el.clientWidth);
    };
    jump();
    const frame = requestAnimationFrame(jump);
    return () => cancelAnimationFrame(frame);
  }, [condensed, pointCount]);

  if (condensed) return <div className="chart-plot">{children}</div>;

  return (
    <div
      className="chart-plot chart-plot--scroll"
      data-can-scroll={pointCount > CHART_VISIBLE_DAYS ? "true" : undefined}
    >
      {pointCount > CHART_VISIBLE_DAYS ? <span className="chart-earlier-hint">‹ earlier</span> : null}
      <div
        className="chart-plot-viewport"
        ref={viewportRef}
        style={{ ["--plot-span" as string]: String(span) }}
      >
        {children}
      </div>
    </div>
  );
}

function scrollWindowYScale(
  id: string,
  labelCount: number,
  valuesForIndices: (from: number, to: number) => Array<number | null | undefined>,
  options: { beginAtZero?: boolean; referenceLines?: number[] } = {},
): Plugin {
  return {
    id,
    beforeUpdate(chart) {
      const viewport = chart.canvas.closest(".chart-plot-viewport");
      if (!(viewport instanceof HTMLElement)) return;
      if (viewport.scrollWidth <= viewport.clientWidth + 1) return;
      const area = chart.chartArea;
      const plotWidth = area?.width ?? viewport.clientWidth;
      if (plotWidth < 8 || labelCount < 2) return;
      const dayPx = plotWidth / labelCount;
      const start = Math.max(0, Math.floor(viewport.scrollLeft / dayPx));
      const end = Math.min(labelCount - 1, start + CHART_VISIBLE_DAYS);
      const bounds = yBoundsForValues(valuesForIndices(start, end), options);
      const y = chart.options.scales?.y;
      if (!bounds || !y || typeof y !== "object") return;
      (y as { min?: number; max?: number }).min = bounds.min;
      (y as { min?: number; max?: number }).max = bounds.max;
    },
  };
}

function bindPlotScroll(chart: Chart, release: Array<() => void>) {
  const viewport = chart.canvas.closest(".chart-plot-viewport");
  if (!(viewport instanceof HTMLElement)) return;
  const onScroll = () => {
    chart.update("none");
  };
  viewport.addEventListener("scroll", onScroll, { passive: true });
  release.push(() => viewport.removeEventListener("scroll", onScroll));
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
          ? "7-day rolling average across all history. Dashed line is the "
          : "Faint dots are daily weigh-ins. The bold line is a 7-day rolling average. Dashed line is the "}
        {model.goalWeightKg} kg goal.
      </p>
    </section>
  );
}

export function CaloriesChartTile({
  canvasRef,
  data,
  model,
}: {
  canvasRef: RefObject<HTMLCanvasElement | null>;
  data: DietDashboardView;
  model: DietChartModel;
}) {
  const daily = data.targets.calories_kcal.toLocaleString("en-AU");
  return (
    <section className="card chart-tile" data-tab-group="diet" data-tile="burn">
      <h2>Calories vs WHOOP burn</h2>
      <PeriodAverage text={formatKcalPerDay(model.averages.kcalPerDay)} />
      <ScrollableChartWrap condensed={model.condensed} pointCount={model.labels.length}>
        <div className="chart-wrap">
          <canvas ref={canvasRef} aria-label="Calories versus WHOOP burn chart" />
        </div>
      </ScrollableChartWrap>
      <p className="note">
        {model.condensed
          ? `WHOOP burn trend with full history. Dashed is ${daily} kcal food target. Planned days aren’t shown.`
          : `Food vs closed-day WHOOP burn. Dashed is ${daily} kcal.${model.openToday ? " Today is in progress." : ""} Planned days aren’t shown.`}
      </p>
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
  const fixed = fixedTdeeCumulativeForChartDays(
    data.days.map((day) => ({
      plotted: day.deficit_kcal != null,
      foodKcal: day.kcal,
      whoopKcal: day.whoop_burn_kcal,
    })),
  );
  const kcalPerKg = data.kcal_per_kg.toLocaleString("en-AU");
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
              {fixedTdeeSeriesLabel()}
            </div>
            <div className="big">{formatNumber(Math.round(fixed.cumulativeDeficitKcal))} kcal</div>
            <div className="deficit-kg">≈ {formatNumber(fixed.expectedKgLost, 2)} kg</div>
          </div>
        </div>
      </div>
      <ScrollableChartWrap condensed={model.condensed} pointCount={model.labels.length}>
        <div className="chart-wrap">
          <canvas
            ref={canvasRef}
            aria-label={`Cumulative deficit chart comparing WHOOP burn with ${fixedTdeeSeriesLabel()}`}
          />
        </div>
      </ScrollableChartWrap>
      <p className="note">
        WHOOP is burn minus food. {fixedTdeeSeriesLabel()} uses that burn. Kg at {kcalPerKg} kcal/kg.
        {data.in_progress_label ? ` ${data.in_progress_label} isn’t counted yet.` : ""}
      </p>
    </section>
  );
}

function amountPair(current: number, target: number, unit: string): string {
  const digits = (value: number) => (Number.isInteger(value) ? 0 : 1);
  return `${formatNumber(current, digits(current))} / ${formatNumber(target, digits(target))} ${unit}`;
}

function TodayMeter({
  current,
  target,
  unit,
  label,
}: {
  current: number;
  target: number;
  unit: string;
  label: string;
}) {
  const text = amountPair(current, target, unit);
  const meterMax = Math.max(target, 0);
  return (
    <div className="today-meter">
      <div className="today-meter-row">
        <span className="today-meter-kicker">{label}</span>
        <span className="today-meter-value">{text}</span>
      </div>
      <div
        className="bar"
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={meterMax}
        aria-valuenow={Math.min(Math.max(current, 0), meterMax)}
        aria-valuetext={text}
      >
        <span style={{ width: `${clampPercent(current, target)}%` }} />
      </div>
    </div>
  );
}

export function ProteinChartTile({
  proteinRef,
  data,
  model,
  today,
  focusDate,
}: {
  proteinRef: RefObject<HTMLCanvasElement | null>;
  data: DietDashboardView;
  model: DietChartModel;
  today: string;
  focusDate: string;
}) {
  const proteinDaily = data.targets.protein_g.toLocaleString("en-AU");
  const proteinWeekly = model.targets.protein_g.toLocaleString("en-AU");
  const todayRow = data.today.date === focusDate ? data.today : (data.days.find((day) => day.date === focusDate) ?? null);
  const meterLabel = focusDate === today ? "Today" : (todayRow?.label ?? "Today");
  return (
    <section className="card chart-tile" data-tab-group="diet" data-tile="protein">
      <h2>Protein</h2>
      <PeriodAverage text={formatProteinPerDay(model.averages.proteinPerDay)} />
      {todayRow ? (
        <TodayMeter label={meterLabel} current={todayRow.protein_g} target={data.targets.protein_g} unit="g" />
      ) : null}
      <ScrollableChartWrap condensed={model.condensed} pointCount={model.labels.length}>
        <div className="chart-wrap">
          <canvas ref={proteinRef} aria-label="Protein chart" />
        </div>
      </ScrollableChartWrap>
      <p className="note">
        {model.condensed
          ? `Average protein trend vs ${proteinDaily} g target.`
          : `Daily protein vs ${proteinDaily} g. Violet line averages completed days.`}
        {model.openToday ? " Today’s bar is in progress." : ""}
      </p>
    </section>
  );
}

function formatKTick(value: string | number): string {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return "";
  if (Math.abs(n) >= 1000) {
    const thousands = n / 1000;
    const rounded = Math.round(thousands * 10) / 10;
    return Number.isInteger(rounded) ? `${rounded}k` : `${rounded.toFixed(1)}k`;
  }
  return String(Math.round(n));
}

function linePointRadius(series: Array<number | null>): number {
  return series.filter((value) => value != null).length < 2 ? 3.5 : 0;
}

const TDEE_CHART_Y_MIN = 1800;
const TDEE_CHART_Y_MAX = 3200;
const MAINTENANCE_BAND_LABEL_PREFIX = "__maintenanceBand";

function clipTdeeChartY(value: number): number {
  return Math.min(TDEE_CHART_Y_MAX, Math.max(TDEE_CHART_Y_MIN, value));
}

function isHiddenTdeeSeries(label: string): boolean {
  return label.includes("Budget") || label.startsWith(MAINTENANCE_BAND_LABEL_PREFIX);
}

function maintenanceBandBounds(
  points: Array<{ maintenance: number | null; maintenanceSe: number | null }>,
): { lower: Array<number | null>; upper: Array<number | null> } {
  const lower: Array<number | null> = [];
  const upper: Array<number | null> = [];
  for (const point of points) {
    const center = point.maintenance;
    const se = point.maintenanceSe;
    if (center == null || se == null) {
      lower.push(null);
      upper.push(null);
      continue;
    }
    lower.push(clipTdeeChartY(center - se));
    upper.push(clipTdeeChartY(center + se));
  }
  return { lower, upper };
}

function tdeeBudgetLabelPlugin(budget: number, label: string, color: string, card: string): Plugin {
  return {
    id: "tdeeBudgetLabel",
    afterDatasetsDraw(chart) {
      const scale = chart.scales.y;
      const area = chart.chartArea;
      if (!scale || !area) return;
      const y = scale.getPixelForValue(budget);
      if (!Number.isFinite(y) || y < area.top || y > area.bottom) return;
      const { ctx } = chart;
      ctx.save();
      ctx.font = '600 11px -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif';
      const width = ctx.measureText(label).width;
      const textX = area.right - width;
      const textY = y + 10;
      ctx.fillStyle = card;
      ctx.fillRect(textX - 3, textY - 7, width + 6, 14);
      ctx.fillStyle = color;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(label, textX, textY);
      ctx.restore();
    },
  };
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

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof window === "undefined") return;
    if (observed.points.length === 0) return;
    let release: (() => void) | undefined;
    let disposed = false;
    const labels = observed.points.map((point) => point.label);
    const dates = observed.points.map((point) => point.date);
    const maintenance = observed.points.map((point) => chartPoint(point.maintenance));
    const bandBounds = maintenanceBandBounds(observed.points);
    const bandLower = bandBounds.lower.map((value) => chartPoint(value));
    const bandUpper = bandBounds.upper.map((value) => chartPoint(value));
    const eatenAvg = observed.points.map((point) => chartPoint(point.eatenAvg));
    const whoopAvg = observed.points.map((point) => chartPoint(point.whoopAvg));
    const budget = observed.budgetKcal;
    const budgetLabel = formatNumber(Math.round(budget));

    void (chartLibrary ?? import("chart.js")).then((charts) => {
      if (disposed) return;
      const {
        Chart,
        CategoryScale,
        Legend,
        LineController,
        LineElement,
        LinearScale,
        PointElement,
        Tooltip,
      } = charts;
      Chart.register(
        CategoryScale,
        Legend,
        LineController,
        LineElement,
        LinearScale,
        PointElement,
        Tooltip,
      );
      const ink = cssVar("--ink", "#1c1b19");
      const tdee = cssVar("--tdee", "#1b6b45");
      const whoop = cssVar("--tdee-whoop", "#5c6e8a");
      const avg = cssVar("--avg", "#6b3fa0");
      const muted = cssVar("--muted", "#6b6964");
      const line = cssVar("--line", "#e4e0d8");
      const card = cssVar("--card", "#ffffff");
      Chart.defaults.font.family =
        '-apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif';
      Chart.defaults.font.size = 11;
      Chart.defaults.color = muted;
      const hover = chartHoverTooltip("kcal", null, isHiddenTdeeSeries);
      const bandStroke = hexAlpha(tdee, 0.38);
      const bandFill = hexAlpha(tdee, 0.11);
      const config: ChartConfiguration = {
        type: "line",
        data: {
          labels,
          datasets: [
            {
              type: "line",
              label: `${MAINTENANCE_BAND_LABEL_PREFIX}Lower`,
              data: bandLower,
              borderColor: bandStroke,
              borderDash: [3, 3],
              borderWidth: 1,
              pointRadius: 0,
              pointHoverRadius: 0,
              tension: 0.25,
              spanGaps: false,
              fill: false,
              order: 5,
            },
            {
              type: "line",
              label: `${MAINTENANCE_BAND_LABEL_PREFIX}Upper`,
              data: bandUpper,
              borderColor: bandStroke,
              borderDash: [3, 3],
              borderWidth: 1,
              pointRadius: 0,
              pointHoverRadius: 0,
              tension: 0.25,
              spanGaps: false,
              fill: "-1",
              backgroundColor: bandFill,
              order: 5,
            },
            {
              type: "line",
              label: "Maintenance",
              data: maintenance,
              borderColor: tdee,
              backgroundColor: tdee,
              borderWidth: 2.6,
              pointRadius: linePointRadius(maintenance),
              pointHoverRadius: 4,
              pointBackgroundColor: tdee,
              tension: 0.25,
              spanGaps: false,
              order: 3,
            },
            {
              type: "line",
              label: "WHOOP avg",
              data: whoopAvg,
              borderColor: whoop,
              backgroundColor: whoop,
              borderWidth: 2.6,
              pointRadius: linePointRadius(whoopAvg),
              pointHoverRadius: 4,
              pointBackgroundColor: whoop,
              tension: 0.25,
              spanGaps: false,
              order: 3,
            },
            {
              type: "line",
              label: "Eaten avg",
              data: eatenAvg,
              borderColor: avg,
              backgroundColor: avg,
              borderWidth: 2.6,
              pointRadius: linePointRadius(eatenAvg),
              pointHoverRadius: 4,
              pointBackgroundColor: avg,
              tension: 0.25,
              spanGaps: false,
              order: 3,
            },
            {
              type: "line",
              label: "Budget",
              data: labels.map(() => budget),
              borderColor: hexAlpha(muted, 0.75),
              borderDash: [4, 4],
              borderWidth: 1.25,
              pointRadius: 0,
              pointHoverRadius: 0,
              fill: false,
              order: 2,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          layout: { padding: { top: 8, right: 4, bottom: 14, left: 0 } },
          interaction: { mode: "index", intersect: false },
          plugins: {
            legend: {
              display: true,
              position: "bottom",
              labels: {
                color: ink,
                usePointStyle: true,
                pointStyle: "circle",
                boxWidth: 7,
                boxHeight: 7,
                padding: 16,
                font: { size: 12 },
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
              ticks: { color: muted, maxRotation: 0, autoSkip: true },
              border: { display: false },
            },
            y: {
              min: TDEE_CHART_Y_MIN,
              max: TDEE_CHART_Y_MAX,
              grid: { color: line, drawTicks: false },
              ticks: { color: muted, callback: (value) => formatKTick(value) },
              border: { display: false },
            },
          },
        },
        plugins: [tdeeBudgetLabelPlugin(budget, budgetLabel, muted, card)],
      };

      try {
        canvas.style.boxSizing = "content-box";
        const chart = new Chart(canvas, {
          ...config,
          options: {
            ...config.options,
            responsive: false,
            animation: false,
            devicePixelRatio: Math.min(window.devicePixelRatio || 1, 2),
          },
        });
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
  }, [observed]);

  const latest = observed.latest;
  const barTotal = latest?.tdeeRounded ?? 0;
  const baseKcal = latest?.baseKcal ?? 0;
  const workoutKcal = latest?.workoutKcal ?? 0;
  const basePct = barTotal > 0 ? clampPercent(baseKcal, barTotal) : 0;
  const whoopTickPct =
    latest?.whoopAvg != null && barTotal > 0
      ? clampPercent(Math.round(latest.whoopAvg / 10) * 10, barTotal)
      : null;
  const eatenRounded = latest ? Math.round(latest.eatenAvg / 10) * 10 : null;
  const lossDisplay =
    latest != null ? (Math.round(latest.lossKgPerWeek * 10) / 10).toFixed(1) : null;

  return (
    <section className="card chart-tile tdee-tile" data-tab-group="diet" data-tile="tdee">
      <div className="tile-heading">
        <h2>Energy burn</h2>
        <span className="tile-meta">Last {TDEE_WINDOW_DAYS} days</span>
      </div>
      <div className="deficit-stats-wrap">
        <div className="deficit-stat">
          <div className="deficit-stat-label">
            <span className="deficit-swatch" data-series="tdee" aria-hidden="true" />
            Maintenance
          </div>
          <div className="big">
            {latest ? `${formatNumber(latest.tdeeRounded)} kcal/day` : "—"}
            {latest ? (
              <span className="tdee-hero-range">
                {" "}
                (likely {formatTdeeRange(latest.tdeeSdLow, latest.tdeeSdHigh)})
              </span>
            ) : null}
          </div>
          <p className="deficit-stat-label">
            {latest && eatenRounded != null && lossDisplay != null ? (
              <>
                You average {formatNumber(eatenRounded)}, losing about {lossDisplay} kg a week
              </>
            ) : (
              "Your average intake and weight trend appear once enough data is in."
            )}
          </p>
          {latest ? (
            <div className="tdee-breakdown">
              <div className="tdee-bar" aria-hidden="true">
                <div className="tdee-bar-base" style={{ width: `${basePct}%` }} />
                <div className="tdee-bar-workout" style={{ width: `${100 - basePct}%` }} />
                {whoopTickPct != null ? (
                  <span className="tdee-bar-whoop" style={{ left: `${whoopTickPct}%` }}>
                    <span className="tdee-bar-tick" />
                  </span>
                ) : null}
              </div>
              {latest.whoopAvg != null ? (
                <p className="deficit-stat-label">
                  WHOOP {formatNumber(Math.round(latest.whoopAvg / 10) * 10)} · Base{" "}
                  {formatNumber(baseKcal)} · Workouts {formatNumber(workoutKcal)}
                </p>
              ) : (
                <p className="deficit-stat-label">
                  Base {formatNumber(baseKcal)} · Workouts {formatNumber(workoutKcal)}
                </p>
              )}
            </div>
          ) : null}
        </div>
      </div>
      <div className="chart-wrap chart-wrap-tdee">
        <canvas ref={canvasRef} aria-label="Energy burn chart" />
      </div>
    </section>
  );
}
