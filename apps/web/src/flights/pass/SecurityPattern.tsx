import { securityBands } from "./arc.ts";

const BANDS = securityBands();

/**
 * The security pattern behind the pass head: 12 generated sine bands, stroke 0.55, --ink at
 * 9 %, fading out towards the flight number. Our own drawing; decorative.
 */
export function SecurityPattern() {
  return (
    <svg
      class="bp-pattern"
      viewBox="0 0 400 60"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
      focusable="false"
    >
      <g fill="none" stroke="currentColor" stroke-width="0.55">
        {BANDS.map((d) => (
          <path key={d} d={d} />
        ))}
      </g>
    </svg>
  );
}
