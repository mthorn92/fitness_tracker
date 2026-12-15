import { Chart, type Plugin, type Scale } from "chart.js";

export type InternalYAxisSpec = {
  axisId: string;
  side: "left" | "right";
  color: string;
  format: (value: number) => string;
};

const LABEL_INSET_PX = 3;
const PILL_PAD_X = 4;
const PILL_PAD_Y = 2;
const PILL_RADIUS = 3;

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function hexAlpha(color: string, alpha: number): string {
  if (color.startsWith("#") && color.length === 7) {
    const r = parseInt(color.slice(1, 3), 16);
    const g = parseInt(color.slice(3, 5), 16);
    const b = parseInt(color.slice(5, 7), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  return color;
}

/** No gutter for external tick labels or titles; grid starts at chart padding. */
export function compactDietYAfterFit(scale: Scale) {
  scale.width = 0;
  scale.paddingTop = 0;
  scale.paddingBottom = 0;
  scale.paddingLeft = 0;
  scale.paddingRight = 0;
}

/** Shared y-axis options for diet tiles: hidden ticks/titles, zero reserved width. */
export function dietCompactYAxis<T extends Record<string, unknown>>(axis: T): T {
  return {
    ...axis,
    ticks: {
      ...(typeof axis.ticks === "object" && axis.ticks != null ? axis.ticks : {}),
      display: false,
      padding: 0,
    },
    title: {
      ...(typeof axis.title === "object" && axis.title != null ? axis.title : {}),
      display: false,
    },
    afterFit: compactDietYAfterFit,
  };
}

function needsPill(text: string, textWidth: number): boolean {
  return text.includes(",") || textWidth > 26;
}

/** Draw y-axis tick numbers inside the plot; pair with `dietCompactYAxis`. */
export function internalYAxisLabelsPlugin(axes: InternalYAxisSpec[], surfaceColor: string): Plugin {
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
        for (const tick of scale.ticks) {
          const number = Number(tick.value);
          if (!Number.isFinite(number)) continue;
          const y = scale.getPixelForValue(number);
          if (y < area.top - 1 || y > area.bottom + 1) continue;
          const text = spec.format(number);
          if (!text) continue;
          const textWidth = ctx.measureText(text).width;
          const pillH = size + PILL_PAD_Y * 2;
          const pillW = textWidth + PILL_PAD_X * 2;
          const pillY = y - pillH / 2;
          if (spec.side === "left") {
            const textX = area.left + LABEL_INSET_PX;
            const pillX = textX - PILL_PAD_X;
            if (needsPill(text, textWidth)) {
              ctx.fillStyle = hexAlpha(surfaceColor, 0.9);
              roundRectPath(ctx, pillX, pillY, pillW, pillH, PILL_RADIUS);
              ctx.fill();
            }
            ctx.fillStyle = spec.color;
            ctx.textAlign = "left";
            ctx.fillText(text, textX, y);
          } else {
            const textX = area.right - LABEL_INSET_PX;
            const pillX = textX - textWidth - PILL_PAD_X;
            if (needsPill(text, textWidth)) {
              ctx.fillStyle = hexAlpha(surfaceColor, 0.9);
              roundRectPath(ctx, pillX, pillY, pillW, pillH, PILL_RADIUS);
              ctx.fill();
            }
            ctx.fillStyle = spec.color;
            ctx.textAlign = "right";
            ctx.fillText(text, textX, y);
          }
        }
      }
      ctx.restore();
    },
  };
}