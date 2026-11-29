import type { Bounds } from "./camera.ts";

/*
 * Where a stamp's fly-to goes. Pure: the engine fetches the
 * countries file (`public/map/countries-110m.json`, the visa layer's own source) and asks here.
 * A country whose shape touches both sides of the antimeridian (RU, FJ, US) has parts at -180 and
 * +180, so its whole box spans the world; it is framed by its largest polygon's box instead.
 */

export type Position = readonly [number, number];
type Ring = readonly Position[];

export interface CountryGeometry {
  type: "Polygon" | "MultiPolygon";
  coordinates: readonly Ring[] | readonly (readonly Ring[])[];
}

export interface CountryShapes {
  features: readonly { properties: { id: string }; geometry: CountryGeometry }[];
  /** Countries too small for a shape (the file's own list): they fly to their dot. */
  noShape?: readonly string[];
}

export type FlyTarget =
  | { kind: "bounds"; bounds: Bounds }
  | { kind: "point"; center: [number, number]; zoom: number };

/** The zoom a dot-only country is shown at (the visa map's maximum). */
export const POINT_ZOOM = 5;
/** A box wider than this (degrees of longitude) is a country across the antimeridian. */
const CROSSING_SPAN = 180;

function boxOf(ring: Ring): [number, number, number, number] {
  let w = Number.POSITIVE_INFINITY;
  let s = Number.POSITIVE_INFINITY;
  let e = Number.NEGATIVE_INFINITY;
  let n = Number.NEGATIVE_INFINITY;
  for (const [lon, lat] of ring) {
    w = Math.min(w, lon);
    e = Math.max(e, lon);
    s = Math.min(s, lat);
    n = Math.max(n, lat);
  }
  return [w, s, e, n];
}

/** The polygons of a geometry, each as its outer ring. */
function outerRings(g: CountryGeometry): Ring[] {
  if (g.type === "Polygon") {
    const outer = (g.coordinates as readonly Ring[])[0];
    return outer ? [outer] : [];
  }
  return (g.coordinates as readonly (readonly Ring[])[]).flatMap((p) => (p[0] ? [p[0]] : []));
}

/**
 * The box to frame for a geometry: all of it, or for one that spans over 180 degrees of longitude
 * (across the antimeridian) the box of its largest polygon (by box area). Null with no ring.
 */
export function countryBounds(g: CountryGeometry): Bounds | null {
  const boxes = outerRings(g)
    .filter((r) => r.length > 0)
    .map(boxOf);
  if (boxes.length === 0) return null;
  let w = Number.POSITIVE_INFINITY;
  let s = Number.POSITIVE_INFINITY;
  let e = Number.NEGATIVE_INFINITY;
  let n = Number.NEGATIVE_INFINITY;
  for (const b of boxes) {
    w = Math.min(w, b[0]);
    s = Math.min(s, b[1]);
    e = Math.max(e, b[2]);
    n = Math.max(n, b[3]);
  }
  let pick: [number, number, number, number] = [w, s, e, n];
  if (e - w > CROSSING_SPAN) {
    let best = -1;
    for (const b of boxes) {
      const area = (b[2] - b[0]) * (b[3] - b[1]);
      if (area > best) {
        best = area;
        pick = b;
      }
    }
  }
  return [
    [pick[0], pick[1]],
    [pick[2], pick[3]],
  ];
}

/**
 * Where `iso2` flies: its (largest-polygon) box, or for a `noShape` country its dot at zoom 5;
 * null for a country the file and the dots do not know (the fly-to then does nothing).
 */
export function flyTarget(
  iso2: string,
  shapes: CountryShapes,
  dots: readonly { id: string; lon: number; lat: number }[],
): FlyTarget | null {
  const id = iso2.toUpperCase();
  const feature = shapes.features.find((f) => f.properties.id === id);
  if (feature && !shapes.noShape?.includes(id)) {
    const bounds = countryBounds(feature.geometry);
    if (bounds) return { kind: "bounds", bounds };
  }
  const dot = dots.find((d) => d.id === id);
  return dot ? { kind: "point", center: [dot.lon, dot.lat], zoom: POINT_ZOOM } : null;
}
