/** Y bounds for a horizontally scrolled chart window (with padding). */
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
  if (options.beginAtZero) outMin = Math.min(0, outMin);
  return { min: outMin, max: outMax };
}