import { regionOf, type StampRegion, stampDate } from "./stamp.ts";

/**
 * One shape per region, in a 120-unit box, outlined at 2.5. Our own drawings. "other" (a
 * country core has no region for) is a landscape frame with an inner hairline, so it can't be
 * mistaken for any of the four.
 */
const SHAPES: Record<StampRegion, () => preact.JSX.Element> = {
  eu: () => <circle cx="60" cy="60" r="54" />,
  ap: () => <rect x="8" y="8" width="104" height="104" rx="22" />,
  am: () => <path d="M38 7h44l31 31v44l-31 31H38L7 82V38z" stroke-linejoin="round" />,
  afme: () => <path d="M60 4l52 30v52l-52 30L8 86V34z" stroke-linejoin="round" />,
  other: () => (
    <>
      <rect x="3" y="15" width="114" height="90" rx="7" />
      <rect x="9.5" y="21.5" width="101" height="77" rx="3" stroke-width="1" />
    </>
  ),
};

export interface StampArtProps {
  /** ISO 3166-1 alpha-2 country code. */
  country: string;
  /** First-landing date, "YYYY-MM-DD". */
  date: string;
  /** Overrides the shape picked from the country (the passport passes core's region). */
  region?: StampRegion;
}

/**
 * The stamp drawing itself: the region's shape, the ISO code, a short rule and the
 * first-landing date, all in `currentColor`. Matte: one flat ink, no fill, no gradient. Always
 * decorative; the caller says it in words.
 */
export function StampArt({ country, date, region }: StampArtProps) {
  const Shape = SHAPES[region ?? regionOf(country)];
  return (
    <svg viewBox="0 0 120 120" aria-hidden="true" focusable="false">
      <g fill="none" stroke="currentColor" stroke-width="2.5">
        <Shape />
      </g>
      <text
        x="60"
        y="62"
        text-anchor="middle"
        font-size="36"
        font-weight="600"
        letter-spacing="-0.5"
        fill="currentColor"
      >
        {country.toUpperCase()}
      </text>
      <path d="M46 75h28" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
      <text
        x="60"
        y="96"
        text-anchor="middle"
        font-size="15"
        font-weight="600"
        letter-spacing="1"
        fill="currentColor"
      >
        {stampDate(date)}
      </text>
    </svg>
  );
}
