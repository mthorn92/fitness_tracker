import { Chart, type Plugin } from "chart.js";

export type InternalYAxisSpec = {
  axisId: string;
  side: "left" | "right";
  color: string;
  format: (value: number) => string;
};

const LABEL_INSET_PX = 4;

/** Draw y-axis tick numbers inside the plot; pair with `display: false` on axis ticks. */
export function internalYAxisLabelsPlugin(axes: InternalYAxisSpec[]): Plugin {
  return {
    id: "internalYAxisLabels",
    afterDatasetsDraw(chart) {
      const area = chart.chartArea;
      if (!area) return;
      const { ctx } = chart;
      const family =
        Chart.defaults.font.family ||
        '-apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif';
      const size = Chart.defaults.font?.size ?? 11;
      ctx.save();
      ctx.font = `${size}px ${family}`;
      ctx.textBaseline = "middle";
      for (const spec of axes) {
        const scale = chart.scales[spec.axisId];
        if (!scale) continue;
        ctx.fillStyle = spec.color;
        for (const tick of scale.ticks) {
          const number = Number(tick.value);
          if (!Number.isFinite(number)) continue;
          const y = scale.getPixelForValue(number);
          if (y < area.top - 1 || y > area.bottom + 1) continue;
          const text = spec.format(number);
          if (!text) continue;
          if (spec.side === "left") {
            ctx.textAlign = "right";
            ctx.fillText(text, area.left + LABEL_INSET_PX, y);
          } else {
            ctx.textAlign = "left";
            ctx.fillText(text, area.right - LABEL_INSET_PX, y);
          }
        }
      }
      ctx.restore();
    },
  };
}