import type { EntryKind } from "@jetward/core";
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { IconMaximize } from "../../ui/icons.tsx";
import { useLand } from "../passport/land.ts";
import type { CountryShapes } from "./countries.ts";
import { drawCountries, entryView } from "./entry-map.ts";
import { MapSvg } from "./MapSvg.tsx";

export interface EntryMapProps {
  /** Null while the shapes load or if they failed: the bare land shows instead. */
  shapes: CountryShapes | null;
  /** The kind of every destination in the matrix. */
  kinds: Readonly<Record<string, EntryKind>>;
  /** Opens the full-screen map. */
  onOpen: () => void;
  /** The text VoiceOver reads (role="img" of the picture). */
  label: string;
}

/**
 * The Where page's map: a still picture of the world in its four tier colours, always the
 * bundled offline world. No gestures, no overlays, no pan or zoom; a tap anywhere on it opens the
 * full-screen map (VisaMap.tsx, on the shared stage).
 */
export function EntryMap({ shapes, kinds, onOpen, label }: EntryMapProps) {
  const box = useRef<HTMLButtonElement>(null);
  const [w, setW] = useState(0);
  const land = useLand();

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setW(Math.round(el.getBoundingClientRect().width));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const geo = useMemo(() => (w > 0 ? entryView(w) : null), [w]);
  const countries = useMemo(
    () => (shapes ? drawCountries(shapes.paths, kinds) : null),
    [shapes, kinds],
  );

  return (
    <button
      ref={box}
      type="button"
      class="wg-map"
      aria-label="Open the full-screen map"
      onClick={onOpen}
    >
      {geo ? <MapSvg geo={geo} countries={countries} land={land} label={label} /> : null}
      <span class="wg-map__tag" aria-hidden="true">
        Tap to open <IconMaximize size={12} stroke={2.4} />
      </span>
    </button>
  );
}
