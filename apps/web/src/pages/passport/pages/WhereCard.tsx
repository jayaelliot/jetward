import { navigate } from "../../../lib/router.ts";
import { IconChevronRight, IconGlobe } from "../../../ui/icons.tsx";

/** The "Where can I go" row's data (visa session; `pages/where/where-row.ts`). */
export interface WhereRowData {
  href: string;
  title: string;
  sub: string;
  spoken: string;
}

/** One row card that opens the Where screen. Renders nothing without data. */
export function WhereCard({ row }: { row: WhereRowData }) {
  return (
    <section class="bk-page bk-where">
      <button
        type="button"
        class="bk-where__row"
        aria-label={row.spoken}
        onClick={() => navigate(row.href)}
      >
        <span class="bk-where__tile" aria-hidden="true">
          <IconGlobe size={22} stroke={1.75} />
        </span>
        <span class="bk-where__text" aria-hidden="true">
          <span class="bk-where__title">{row.title}</span>
          <span class="bk-where__sub t-foot">{row.sub}</span>
        </span>
        <IconChevronRight class="bk-where__chev" size={20} />
      </button>
    </section>
  );
}
