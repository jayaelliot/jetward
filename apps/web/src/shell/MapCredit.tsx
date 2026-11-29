import { useEffect, useState } from "preact/hooks";
import { ONLINE_ATTRIBUTION } from "../map/basemap-style.ts";
import { OFFLINE_ATTRIBUTION } from "../map/offline-style.ts";
import { SATELLITE_ATTRIBUTIONS } from "../map/satellite-style.ts";
import { useStageStatus } from "../map/stage.ts";
import { IconInfo } from "../ui/icons.tsx";
import "../ui/glass.css";
import "./MapCredit.css";

/** How long the full credit shows when the app opens, unless the map is touched first. */
const SHOW_MS = 5000;
/** Folded once per app launch; coming back to the map keeps just the ⓘ. */
let folded = false;

/**
 * The credit parts for what the map shows: the OpenFreeMap line for the labels; in Satellite two
 * rows, the imagery's credits and the labels'; Natural Earth on the offline outline
 * map. Each part stays whole; the credit wraps between them.
 */
export function creditParts(status: { offline: boolean; satellite?: boolean }): string[] {
  if (status.offline) return [`Offline map · ${OFFLINE_ATTRIBUTION}`];
  const labels = ONLINE_ATTRIBUTION.split(/ (?=© )/);
  if (!status.satellite) return labels;
  const [eox, nasa] = SATELLITE_ATTRIBUTIONS;
  return [`Imagery: ${eox} · ${nasa}`, `Labels: ${labels.join(" ")}`];
}

/**
 * The map credit. When the app opens the
 * full credit shows on the top row, left of the location button. It folds into a small ⓘ after
 * five seconds or on the first touch of the map; the ⓘ always stays and opens Data sources. This
 * is the collapsed form OpenStreetMap's attribution guidelines allow for interactive maps
 * (https://osmfoundation.org/wiki/Licence/Attribution_Guidelines: collapse "automatically on map
 * interaction" or "after five seconds", with an "(i)" button in the corner to find it again), and
 * what MapLibre's own compact attribution does for OpenFreeMap. Offline it names the outline map.
 * In Satellite it also names EOX and NASA GIBS; the ⓘ sits left of the Map / Satellite button.
 */
export function MapCredit() {
  const status = useStageStatus();
  const [open, setOpen] = useState(!folded);

  useEffect(() => {
    if (!open) return;
    const fold = () => {
      folded = true;
      setOpen(false);
    };
    const timer = setTimeout(fold, SHOW_MS);
    const stage = document.querySelector(".ms-stage");
    stage?.addEventListener("pointerdown", fold, { passive: true });
    stage?.addEventListener("wheel", fold, { passive: true });
    return () => {
      clearTimeout(timer);
      stage?.removeEventListener("pointerdown", fold);
      stage?.removeEventListener("wheel", fold);
    };
  }, [open]);

  if (status.unavailable) return null;
  // Each part stays whole; on narrow screens the credit wraps between them, never truncates.
  const parts = creditParts(status);
  const text = parts.join(" ");
  // Over imagery the open credit is a glass card under the button row (no sea colour to sit on).
  const sat = status.satellite === true && !status.offline;
  return (
    <>
      {/* The text is for the eye; the ⓘ is the link and carries the credit for screen readers. */}
      <span
        class={`sh-credit${open ? "" : " sh-credit--folded"}${sat ? " sh-credit--sat ui-glass" : ""}`}
        aria-hidden="true"
      >
        {sat
          ? parts.map((p) => (
              <span key={p} class="sh-credit__row">
                {p}
              </span>
            ))
          : parts.map((p, i) => (
              <span key={p}>
                {i > 0 ? " " : null}
                {/* A short name stays whole; a long sentence may wrap inside itself. */}
                <span class={p.length <= 40 ? "sh-credit__part" : undefined}>{p}</span>
              </span>
            ))}
      </span>
      <a
        href="/data-sources"
        class={sat ? "sh-credit-i sh-credit-i--sat" : "sh-credit-i"}
        aria-label={`Map data: ${text}. Data sources`}
      >
        <IconInfo size={18} stroke={1.75} />
      </a>
    </>
  );
}
