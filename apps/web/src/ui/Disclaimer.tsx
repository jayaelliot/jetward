import { DISCLAIMER, dataSourceLine, overrideSourceLine } from "@jetward/core";
import "../pages/where/Where.css";

/**
 * The two lines every entry view carries: rules change, and where the data comes from
 * (with its date, from the bundled matrix, never hard-coded). The source links to Data sources.
 * Without a matrix (loading, failed) the date is left out.
 */
export function Disclaimer({
  dataDate,
  override,
  class: className,
}: {
  dataDate?: string | undefined;
  /** The country's entry comes from a hand-kept correction: its own source line. */
  override?: { checked: string; until: string | null } | undefined;
  class?: string;
}) {
  return (
    <div class={className ? `wg-disc ${className}` : "wg-disc"}>
      <p class="t-foot">{DISCLAIMER}</p>
      <p class="t-foot">
        <a href="/data-sources" class="wg-disc__link">
          {override
            ? overrideSourceLine(override)
            : dataDate
              ? dataSourceLine(dataDate)
              : "visafreely.com data"}
        </a>
      </p>
    </div>
  );
}
