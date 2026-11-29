import type { ComponentChildren, JSX } from "preact";
import { PLANE_PATH } from "./plane-path.ts";

/*
 * Icons. Lucide 1.70.0 path data is inlined below (ISC, partly MIT via Feather;
 * see LICENSE-lucide.txt). The plane, the departure/arrival discs, the tab icons and the spinner
 * are our own drawings.
 *
 * Every icon uses currentColor and is aria-hidden: an icon-only control carries its own
 * aria-label. Inline icons default to 1em so they scale with the text; controls and tabs pass a
 * fixed `size`.
 */

export interface IconProps {
  /** Pixels, or "1em" (the default) to follow the surrounding text. */
  size?: number | string;
  /** Stroke width in the 24-unit grid (Lucide default 2). */
  stroke?: number;
  class?: string;
}

type Body = () => ComponentChildren;

function draw(body: Body, defaults: { stroke?: number; filled?: boolean } = {}) {
  return function Icon({ size = "1em", stroke, class: className }: IconProps): JSX.Element {
    const filled = defaults.filled === true;
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill={filled ? "currentColor" : "none"}
        stroke={filled ? "none" : "currentColor"}
        stroke-width={filled ? undefined : (stroke ?? defaults.stroke ?? 2)}
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
        focusable="false"
        class={className ? `ui-icon ${className}` : "ui-icon"}
      >
        {body()}
      </svg>
    );
  };
}

/* ---- Lucide 1.70.0 ------------------------------------------------------------------------ */

export const IconPlus = draw(() => (
  <>
    <path d="M5 12h14" />
    <path d="M12 5v14" />
  </>
));

export const IconMinus = draw(() => <path d="M5 12h14" />);

export const IconX = draw(() => (
  <>
    <path d="M18 6 6 18" />
    <path d="m6 6 12 12" />
  </>
));

export const IconChevronLeft = draw(() => <path d="m15 18-6-6 6-6" />);

export const IconChevronRight = draw(() => <path d="m9 18 6-6-6-6" />);

export const IconChevronDown = draw(() => <path d="m6 9 6 6 6-6" />);

export const IconMaximize = draw(() => (
  <>
    <path d="M15 3h6v6" />
    <path d="m21 3-7 7" />
    <path d="m3 21 7-7" />
    <path d="M9 21H3v-6" />
  </>
));

export const IconChevronsUpDown = draw(() => (
  <>
    <path d="m7 15 5 5 5-5" />
    <path d="m7 9 5-5 5 5" />
  </>
));

export const IconCheck = draw(() => <path d="M20 6 9 17l-5-5" />);

export const IconGlobe = draw(() => (
  <>
    <circle cx="12" cy="12" r="10" />
    <path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20" />
    <path d="M2 12h20" />
  </>
));

export const IconNavigation = draw(() => <polygon points="3 11 22 2 13 21 11 13 3 11" />);

/** Lucide navigation-2: the upright location arrow (Follow the plane). */
export const IconNavigation2 = draw(() => <polygon points="12 2 19 21 12 17 5 21 12 2" />);

/** The Map / Satellite button: a globe outline with two waves of land (our own drawing). */
export const IconMapStyle = draw(() => (
  <>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M3.8 9.5c3 1.6 5.4 1.2 7.4-.6s4.6-2.4 8.9-.4M5.2 16.8c2.4-1.7 4.7-1.6 6.6.1 1.6 1.4 3.5 1.7 6.1.6" />
  </>
));

/** A folded flat map: the "flat map" half of the globe / flat toggle (Lucide "map"). */
export const IconFlatMap = draw(() => (
  <>
    <path d="M14.106 5.553a2 2 0 0 0 1.788 0l3.659-1.83A1 1 0 0 1 21 4.619v12.764a1 1 0 0 1-.553.894l-4.553 2.277a2 2 0 0 1-1.788 0l-4.212-2.106a2 2 0 0 0-1.788 0l-3.659 1.83A1 1 0 0 1 3 19.381V6.618a1 1 0 0 1 .553-.894l4.553-2.277a2 2 0 0 1 1.788 0z" />
    <path d="M15 5.764v15" />
    <path d="M9 3.236v15" />
  </>
));

export const IconEllipsis = draw(() => (
  <>
    <circle cx="12" cy="12" r="1" />
    <circle cx="19" cy="12" r="1" />
    <circle cx="5" cy="12" r="1" />
  </>
));

export const IconBell = draw(() => (
  <>
    <path d="M10.268 21a2 2 0 0 0 3.464 0" />
    <path d="M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326" />
  </>
));

export const IconTriangleAlert = draw(() => (
  <>
    <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" />
    <path d="M12 9v4" />
    <path d="M12 17h.01" />
  </>
));

export const IconCircleX = draw(() => (
  <>
    <circle cx="12" cy="12" r="10" />
    <path d="m15 9-6 6" />
    <path d="m9 9 6 6" />
  </>
));

export const IconCloudOff = draw(() => (
  <>
    <path d="M10.94 5.274A7 7 0 0 1 15.71 10h1.79a4.5 4.5 0 0 1 4.222 6.057" />
    <path d="M18.796 18.81A4.5 4.5 0 0 1 17.5 19H9A7 7 0 0 1 5.79 5.78" />
    <path d="m2 2 20 20" />
  </>
));

export const IconLock = draw(() => (
  <>
    <rect width="18" height="11" x="3" y="11" rx="2" ry="2" />
    <path d="M7 11V7a5 5 0 0 1 10 0v4" />
  </>
));

/** Share links (Lucide "link"). */
export const IconLink = draw(() => (
  <>
    <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
    <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
  </>
));

/** Hide from friends (Lucide "eye-off"). */
export const IconEyeOff = draw(() => (
  <>
    <path d="M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49" />
    <path d="M14.084 14.158a3 3 0 0 1-4.242-4.242" />
    <path d="M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143" />
    <path d="m2 2 20 20" />
  </>
));

/** Quiet hours (Lucide "moon"). */
export const IconMoon = draw(() => <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />);

/** Friends (Lucide "users"). */
export const IconUsers = draw(() => (
  <>
    <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
    <circle cx="9" cy="7" r="4" />
    <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
    <path d="M16 3.13a4 4 0 0 1 0 7.75" />
  </>
));

/** Turn off a share link (Lucide "link-2-off"). */
export const IconLinkOff = draw(() => (
  <>
    <path d="M9 17H7A5 5 0 0 1 7 7" />
    <path d="M15 7h2a5 5 0 0 1 4 8" />
    <line x1="8" x2="12" y1="12" y2="12" />
    <line x1="2" x2="22" y1="2" y2="22" />
  </>
));

/** Flip the pass. */
export const IconRefreshCcw = draw(() => (
  <>
    <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
    <path d="M3 3v5h5" />
    <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
    <path d="M16 16h5v5" />
  </>
));

/** Check now / syncing. */
export const IconRefreshCw = draw(() => (
  <>
    <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" />
    <path d="M21 3v5h-5" />
    <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" />
    <path d="M8 16H3v5" />
  </>
));

export const IconTrash2 = draw(() => (
  <>
    <path d="M10 11v6" />
    <path d="M14 11v6" />
    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
    <path d="M3 6h18" />
    <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
  </>
));

export const IconPencil = draw(() => (
  <>
    <path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z" />
    <path d="m15 5 4 4" />
  </>
));

export const IconSmartphone = draw(() => (
  <>
    <rect width="14" height="20" x="5" y="2" rx="2" ry="2" />
    <path d="M12 18h.01" />
  </>
));

export const IconLaptop = draw(() => (
  <>
    <path d="M18 5a2 2 0 0 1 2 2v8.526a2 2 0 0 0 .212.897l1.068 2.127a1 1 0 0 1-.9 1.45H3.62a1 1 0 0 1-.9-1.45l1.068-2.127A2 2 0 0 0 4 15.526V7a2 2 0 0 1 2-2z" />
    <path d="M20.054 15.987H3.946" />
  </>
));

export const IconKeyRound = draw(() => (
  <>
    <path d="M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z" />
    <circle cx="16.5" cy="7.5" r=".5" fill="currentColor" />
  </>
));

export const IconLogOut = draw(() => (
  <>
    <path d="m16 17 5-5-5-5" />
    <path d="M21 12H9" />
    <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
  </>
));

export const IconSun = draw(() => (
  <>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2v2" />
    <path d="M12 20v2" />
    <path d="m4.93 4.93 1.41 1.41" />
    <path d="m17.66 17.66 1.41 1.41" />
    <path d="M2 12h2" />
    <path d="M20 12h2" />
    <path d="m6.34 17.66-1.41 1.41" />
    <path d="m19.07 4.93-1.41 1.41" />
  </>
));

export const IconRuler = draw(() => (
  <>
    <path d="M21.3 15.3a2.4 2.4 0 0 1 0 3.4l-2.6 2.6a2.4 2.4 0 0 1-3.4 0L2.7 8.7a2.41 2.41 0 0 1 0-3.4l2.6-2.6a2.41 2.41 0 0 1 3.4 0Z" />
    <path d="m14.5 12.5 2-2" />
    <path d="m11.5 9.5 2-2" />
    <path d="m8.5 6.5 2-2" />
    <path d="m17.5 15.5 2-2" />
  </>
));

export const IconBookOpen = draw(() => (
  <>
    <path d="M12 7v14" />
    <path d="M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z" />
  </>
));

export const IconShield = draw(() => (
  <path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" />
));

export const IconExternalLink = draw(() => (
  <>
    <path d="M15 3h6v6" />
    <path d="M10 14 21 3" />
    <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
  </>
));

export const IconInfo = draw(() => (
  <>
    <circle cx="12" cy="12" r="10" />
    <path d="M12 16v-4" />
    <path d="M12 8h.01" />
  </>
));

export const IconClock = draw(() => (
  <>
    <circle cx="12" cy="12" r="10" />
    <path d="M12 6v6l4 2" />
  </>
));

export const IconLuggage = draw(() => (
  <>
    <path d="M6 20a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2" />
    <path d="M8 18V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v14" />
    <path d="M10 20h4" />
    <circle cx="16" cy="20" r="2" />
    <circle cx="8" cy="20" r="2" />
  </>
));

export const IconShare = draw(() => (
  <>
    <path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8" />
    <path d="m16 6-4-4-4 4" />
    <path d="M12 2v13" />
  </>
));

export const IconPlaneTakeoff = draw(() => (
  <>
    <path d="M2 22h20" />
    <path d="M6.36 17.4 4 17l-2-4 1.1-.55a2 2 0 0 1 1.8 0l.17.1a2 2 0 0 0 1.8 0L8 12 5 6l.9-.45a2 2 0 0 1 2.09.2l4.02 3a2 2 0 0 0 2.1.2l4.19-2.06a2.41 2.41 0 0 1 1.73-.17L21 7a1.4 1.4 0 0 1 .87 1.99l-.38.76c-.23.46-.6.84-1.07 1.08L7.58 17.2a2 2 0 0 1-1.22.18Z" />
  </>
));

export const IconPlaneLanding = draw(() => (
  <>
    <path d="M2 22h20" />
    <path d="M3.77 10.77 2 9l2-4.5 1.1.55c.55.28.9.84.9 1.45s.35 1.17.9 1.45L8 8.5l3-6 1.05.53a2 2 0 0 1 1.09 1.52l.72 5.4a2 2 0 0 0 1.09 1.52l4.4 2.2c.42.22.78.55 1.01.96l.6 1.03c.49.88-.06 1.98-1.06 2.1l-1.18.15c-.47.06-.95-.02-1.37-.24L4.29 11.15a2 2 0 0 1-.52-.38Z" />
  </>
));

const TOWER = (
  <>
    <path d="M18.2 12.27 20 6H4l1.8 6.27a1 1 0 0 0 .95.73h10.5a1 1 0 0 0 .96-.73Z" />
    <path d="M8 13v9" />
    <path d="M16 22v-9" />
    <path d="m9 6 1 7" />
    <path d="m15 6-1 7" />
    <path d="M12 6V2" />
    <path d="M13 2h-2" />
  </>
);

/** Lucide `tower-control`: the Airport detail map button while the detail shows. */
export const IconTowerControl = draw(() => TOWER);

/**
 * The same tower struck through (our composition, in the way Lucide draws its "-off" icons): the
 * button while the detail is hidden. The mask cuts a gap either side of the slash. One fixed mask
 * id is fine: every copy is identical.
 */
export const IconTowerControlOff = draw(() => (
  <>
    <defs>
      <mask id="ui-icon-tower-off" maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
        <rect width="24" height="24" fill="#fff" stroke="none" />
        <path d="m2 2 20 20" stroke="#000" stroke-width="5" />
      </mask>
    </defs>
    <g mask="url(#ui-icon-tower-off)">{TOWER}</g>
    <path d="m2 2 20 20" />
  </>
));

/* ---- Our own drawings --------------------------------------------------------------------- */

/** Progress and arc plane (16 / 18 px). Rotate the element to follow a heading. */
export const IconPlane = draw(() => <path d={PLANE_PATH} />, { filled: true });

/**
 * The app mark (Welcome, invite, loading): the passport's route fan, five arcs out of
 * one hub that never cross. Same geometry as the app icon.
 */
export const IconMark = draw(
  () => (
    <>
      <path d="M2.97 21.2Q11.37 18.14 20.23 19.39" />
      <path d="M2.97 21.2Q11.08 14.86 21.22 13.08" />
      <path d="M2.97 21.2Q9.12 12.08 18.84 6.92" />
      <path d="M2.97 21.2Q6.02 10.56 13.71 2.6" />
      <path d="M2.97 21.2Q2.65 12.14 6.63 3.98" />
      <circle cx="20.23" cy="19.39" r="0.81" fill="currentColor" stroke="none" />
      <circle cx="21.22" cy="13.08" r="0.81" fill="currentColor" stroke="none" />
      <circle cx="18.84" cy="6.92" r="0.81" fill="currentColor" stroke="none" />
      <circle cx="13.71" cy="2.6" r="0.81" fill="currentColor" stroke="none" />
      <circle cx="6.63" cy="3.98" r="0.81" fill="currentColor" stroke="none" />
      <circle cx="2.97" cy="21.2" r="1.43" fill="currentColor" stroke="none" />
    </>
  ),
  { stroke: 0.68 },
);

/** Row departure: an 18% tint disc with an arrow leaving up and to the right. */
export const IconDepartDisc = draw(() => (
  <>
    <circle cx="12" cy="12" r="10" fill="currentColor" stroke="none" opacity=".18" />
    <path d="M8.5 15.5l7-7M10 8.5h5.5V14" />
  </>
));

/** Row arrival: the same disc with an arrow coming down and to the right. */
export const IconArriveDisc = draw(() => (
  <>
    <circle cx="12" cy="12" r="10" fill="currentColor" stroke="none" opacity=".18" />
    <path d="M8.5 8.5l7 7M15.5 10v5.5H10" />
  </>
));

/** Tab: Flights (the filled plane). */
export const TabFlights = draw(() => <path d={PLANE_PATH} />, { filled: true });

/** Tab: Passport (a booklet with a globe). */
export const TabPassport = draw(
  () => (
    <>
      <rect x="5" y="3" width="14" height="18" rx="2.5" />
      <circle cx="12" cy="10.5" r="3.6" stroke-width="1.6" />
      <path
        d="M8.4 10.5h7.2M12 6.9c1.4 1.6 1.4 5.6 0 7.2M12 6.9c-1.4 1.6-1.4 5.6 0 7.2M9 17.5h6"
        stroke-width="1.4"
      />
    </>
  ),
  { stroke: 1.8 },
);

/** Tab: Settings (two sliders). */
export const TabSettings = draw(
  () => (
    <>
      <path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
      <circle cx="15" cy="7" r="2.2" />
      <circle cx="9" cy="17" r="2.2" />
    </>
  ),
  { stroke: 1.8 },
);

/** Loading spinner: a three-quarter ring that turns (static under Reduce Motion, base.css). */
export function Spinner({ size = 16, class: className }: IconProps): JSX.Element {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2.5"
      stroke-linecap="round"
      aria-hidden="true"
      focusable="false"
      class={`ui-icon spin${className ? ` ${className}` : ""}`}
    >
      <circle cx="12" cy="12" r="9" opacity=".25" />
      <path d="M21 12a9 9 0 0 0-9-9" />
    </svg>
  );
}
