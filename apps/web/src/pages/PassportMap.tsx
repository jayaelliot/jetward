import type { TargetedKeyboardEvent } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { navigate } from "../lib/router.ts";
import { MapProjectionButton } from "../shell/MapProjectionButton.tsx";
import { MapStyleButton } from "../shell/MapStyleButton.tsx";
import { useViewport } from "../shell/viewport.ts";
import { GlassButton } from "../ui/GlassButton.tsx";
import { InfoCard } from "./passport/InfoCard.tsx";
import { mapHref } from "./passport/map-model.ts";
import { useRouteMap } from "./passport/use-route-map.ts";
import "./PassportMap.css";

/** The close glyph (Lucide x); local, so the shared icon set stays untouched by this page. */
function CloseGlyph() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </svg>
  );
}

/** The info card's height at rest, which the camera leaves room for (selected states grow past it). */
const CARD_FIT_H = 132;
const PANEL_W = 360;

/**
 * The Passport's full-screen route map: every route flown on the app's one
 * map, with year chips, an info card and a Close button. The stage does the drawing
 * (map/passport-layers.ts); this page owns the year, the selection and the card, and computes the
 * passport data on the device (nothing is fetched).
 */
export function PassportMap() {
  const vp = useViewport();
  const { height: vh, safeTop, safeBottom, wide } = vp;
  const map = useRouteMap(
    {
      safeTop,
      sheetTop: vh - safeBottom - 12 - CARD_FIT_H,
      settled: "low",
      wide,
      panelWidth: wide ? PANEL_W : 0,
    },
    mapHref,
  );
  const { year, chips, pickYear, setSel, listOpen, setListOpen, card, rows, label } = map;

  const close = () => navigate("/passport");
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (listOpen) setListOpen(false);
      else close();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [listOpen]);

  const chipRefs = useRef<(HTMLButtonElement | null)[]>([]);
  useEffect(() => {
    const i = chips.findIndex((c) => c.year === year);
    chipRefs.current[i]?.scrollIntoView({ inline: "center", block: "nearest" });
  }, [year, chips.length]);

  function onChipKey(e: TargetedKeyboardEvent<HTMLDivElement>) {
    const i = chips.findIndex((c) => c.year === year);
    const step =
      e.key === "ArrowRight" || e.key === "ArrowDown"
        ? 1
        : e.key === "ArrowLeft" || e.key === "ArrowUp"
          ? -1
          : 0;
    if (!step) return;
    e.preventDefault();
    const next = (i + step + chips.length) % chips.length;
    pickYear(chips[next]?.year ?? null);
    queueMicrotask(() => chipRefs.current[next]?.focus());
  }

  return (
    <section class="pm" aria-label={label}>
      <div class="pm-close">
        <GlassButton overMap label="Close route map" icon={<CloseGlyph />} onClick={close} />
      </div>
      <div class="pm-mapstyle">
        <MapProjectionButton />
        <MapStyleButton />
      </div>

      <div class="pm-chips ui-glass" role="radiogroup" aria-label="Year" onKeyDown={onChipKey}>
        {chips.map((c, i) => {
          const on = c.year === year;
          return (
            // biome-ignore lint/a11y/useSemanticElements: a scrolling chip row, as the brief asks: radiogroup of radio buttons
            <button
              key={c.label}
              type="button"
              role="radio"
              aria-checked={on}
              tabIndex={on ? 0 : -1}
              class={on ? "pm-chip pm-chip--on tnum" : "pm-chip tnum"}
              ref={(el) => {
                chipRefs.current[i] = el;
              }}
              onClick={() => map.pickYear(c.year)}
            >
              {c.label}
            </button>
          );
        })}
      </div>

      <InfoCard
        card={card}
        listOpen={listOpen}
        rows={rows}
        onCloseList={() => setListOpen(false)}
        onDeselect={() => setSel(null)}
        onList={() => setListOpen(true)}
        onPickRoute={(key) => {
          setSel({ kind: "route", key });
          setListOpen(false);
        }}
      />
    </section>
  );
}
