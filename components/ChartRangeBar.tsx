import { CHART_RANGES, type ChartRangeId } from "@/lib/chart-range";

/** Time frame for every diet chart. */
export function ChartRangeBar({
  range,
  onChange,
}: {
  range: ChartRangeId;
  onChange: (range: ChartRangeId) => void;
}) {
  return (
    <div className="range-tabs" role="group" aria-label="Chart time frame">
      {CHART_RANGES.map((item) => (
        <button
          key={item.id}
          type="button"
          aria-pressed={range === item.id}
          onClick={() => onChange(item.id)}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}
