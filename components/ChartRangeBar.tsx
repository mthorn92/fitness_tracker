import type { ChartRangeId } from "@/lib/chart-range";

const COMING_SOON = "All view coming soon";

/** All-on layout is not ready. The switch stays off and does not change the charts. */
export function ChartRangeBar({
  range,
}: {
  range: ChartRangeId;
  onChange: (range: ChartRangeId) => void;
}) {
  return (
    <div className="chart-all-switch-wrap" role="group" aria-label={COMING_SOON}>
      <label className="chart-all-switch is-disabled" title={COMING_SOON} data-range={range}>
        <span className="chart-all-switch-label">All</span>
        <input
          id="chart-all-switch"
          type="checkbox"
          role="switch"
          aria-checked={false}
          aria-label={COMING_SOON}
          title={COMING_SOON}
          checked={false}
          disabled
          onChange={() => {}}
        />
        <span className="chart-all-switch-track" aria-hidden="true">
          <span className="chart-all-switch-thumb" />
        </span>
      </label>
    </div>
  );
}
