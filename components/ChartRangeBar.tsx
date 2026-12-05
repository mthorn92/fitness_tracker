import { chartAllEnabled, type ChartRangeId } from "@/lib/chart-range";

export function ChartRangeBar({
  range,
  onChange,
}: {
  range: ChartRangeId;
  onChange: (range: ChartRangeId) => void;
}) {
  const allOn = chartAllEnabled(range);
  const id = "chart-all-switch";

  function toggle() {
    onChange(allOn ? "14d" : "all");
  }

  return (
    <div className="chart-all-switch-wrap" role="group" aria-label="Chart range">
      <label className="chart-all-switch" htmlFor={id}>
        <span className="chart-all-switch-label">All</span>
        <input
          id={id}
          type="checkbox"
          role="switch"
          aria-checked={allOn}
          checked={allOn}
          onChange={toggle}
        />
        <span className="chart-all-switch-track" aria-hidden="true">
          <span className="chart-all-switch-thumb" />
        </span>
      </label>
    </div>
  );
}