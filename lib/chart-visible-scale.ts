/**
 * Expand padded bounds onto a 1/2/2.5/5/10 grid so axis ticks stay round.
 * `beginAtZero` keeps a positive floor at 0 and does not lift a negative floor.
 */
export function niceAxisBounds(
  min: number,
  max: number,
  beginAtZero = false,
): { min: number; max: number; step: number } {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return { min: 0, max: 1, step: 1 };
  const lo = Math.min(min, max);
  const hi = Math.max(min, max);
  const span = Math.max(hi - lo, 1e-9);
  const rough = span / 5;
  const exp = 10 ** Math.floor(Math.log10(rough));
  const mantissa = rough / exp;
  const base = mantissa <= 1 ? 1 : mantissa <= 2 ? 2 : mantissa <= 2.5 ? 2.5 : mantissa <= 5 ? 5 : 10;
  const step = base * exp;
  let outMin = Math.floor((lo + step * 1e-9) / step) * step;
  let outMax = Math.ceil((hi - step * 1e-9) / step) * step;
  if (beginAtZero && outMin > 0) outMin = 0;
  if (outMax <= outMin) outMax = outMin + step;
  const places = Math.min(8, Math.max(0, -Math.floor(Math.log10(step))) + 2);
  const factor = 10 ** places;
  return {
    min: Math.round(outMin * factor) / factor,
    max: Math.round(outMax * factor) / factor,
    step: Math.round(step * factor) / factor,
  };
}

/** Y bounds fitted to the values drawn in the selected time frame. */
export function yBoundsForValues(
  values: Array<number | null | undefined>,
  options: { beginAtZero?: boolean; referenceLines?: number[] } = {},
): { min: number; max: number } | null {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const value of values) {
    if (value == null || !Number.isFinite(value)) continue;
    min = Math.min(min, value);
    max = Math.max(max, value);
  }
  const refs = options.referenceLines ?? [];
  for (const ref of refs) {
    if (!Number.isFinite(ref)) continue;
    const span = max > min ? max - min : Math.max(Math.abs(ref), 1);
    const pad = span * 0.12;
    if (ref >= min - pad && ref <= max + pad) {
      min = Math.min(min, ref);
      max = Math.max(max, ref);
    }
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) return null;
  if (min === max) {
    const bump = Math.max(1, Math.abs(min) * 0.08);
    min -= bump;
    max += bump;
  }
  const span = max - min;
  const pad = span * 0.08;
  let outMin = min - pad;
  const outMax = max + pad;
  if (options.beginAtZero) {
    if (min >= 0) outMin = 0;
    else if (outMin > 0) outMin = 0;
  }
  return { min: outMin, max: outMax };
}