import { useEffect, useState } from "preact/hooks";
import { DEG, MAX_LAT, mercY } from "../passport/route-map.ts";

/**
 * The bundled Natural Earth 110 m countries (/map/countries-110m.json, precached by the service
 * worker, so it loads offline) as one SVG path per country, built once per session.
 * Same world units as the Passport land: x = longitude in radians (absolute, not centred),
 * y = −Mercator y, so the caller places them with landTransform/landCopies.
 */
const r4 = (n: number) => Math.round(n * 10000) / 10000;

export interface CountryPath {
  /** ISO alpha-2, the key of the entry matrix. */
  id: string;
  /** Path data in absolute world units. Draw with fill-rule evenodd (lakes are holes). */
  d: string;
  /** Bounding-box area in world units, used for the draw order. */
  area: number;
}

export interface CountryShapes {
  /** Largest first, so small countries are drawn (and hit) on top. Antarctica is left out. */
  paths: CountryPath[];
  /** Countries the file has no shape for (islands too small for 110 m): the list still has them. */
  noShape: string[];
}

interface CountryCollection {
  noShape?: string[];
  features: {
    properties?: { id?: string } | null;
    geometry: { type: string; coordinates: unknown } | null;
  }[];
}

/** Antarctica is not drawn: Mercator is clamped at ±82° and nobody enters it by air. */
const NOT_DRAWN = new Set(["AQ"]);

export function countryPaths(geo: CountryCollection): CountryShapes {
  const paths: CountryPath[] = [];
  for (const f of geo.features) {
    const id = f.properties?.id;
    const g = f.geometry;
    if (!id || !g || NOT_DRAWN.has(id)) continue;
    const polys =
      g.type === "Polygon"
        ? [g.coordinates as [number, number][][]]
        : g.type === "MultiPolygon"
          ? (g.coordinates as [number, number][][][])
          : [];
    const d: string[] = [];
    let x0 = Number.POSITIVE_INFINITY;
    let x1 = Number.NEGATIVE_INFINITY;
    let y0 = Number.POSITIVE_INFINITY;
    let y1 = Number.NEGATIVE_INFINITY;
    for (const poly of polys) {
      for (const ring of poly) {
        if (ring.length < 3) continue;
        const xy = ring.map(([lon, lat]) => {
          const x = (lon as number) * DEG;
          const y = -mercY(Math.max(-MAX_LAT, Math.min(MAX_LAT, lat as number)));
          x0 = Math.min(x0, x);
          x1 = Math.max(x1, x);
          y0 = Math.min(y0, y);
          y1 = Math.max(y1, y);
          return `${r4(x)} ${r4(y)}`;
        });
        d.push(`M${xy.join("L")}Z`);
      }
    }
    if (d.length === 0) continue;
    paths.push({ id, d: d.join(""), area: (x1 - x0) * (y1 - y0) });
  }
  paths.sort((a, b) => b.area - a.area || (a.id < b.id ? -1 : 1));
  return { paths, noShape: [...(geo.noShape ?? [])] };
}

let cached: CountryShapes | null = null;
let pending: Promise<CountryShapes | null> | null = null;

/** Fetches and builds once; resolves null when the file is missing (the caller shows bare land). */
function loadCountries(): Promise<CountryShapes | null> {
  if (cached) return Promise.resolve(cached);
  pending ??= fetch("/map/countries-110m.json")
    .then((r) => (r.ok ? r.json() : null))
    .then((geo) => {
      cached = geo ? countryPaths(geo as CountryCollection) : null;
      if (!cached) pending = null;
      return cached;
    })
    .catch(() => {
      pending = null;
      return null;
    });
  return pending;
}

/** The country shapes, or null while they load (or if they failed: `failed`). */
export function useCountries(): {
  shapes: CountryShapes | null;
  failed: boolean;
} {
  const [shapes, setShapes] = useState(cached);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (shapes) return;
    let live = true;
    void loadCountries().then((s) => {
      if (!live) return;
      if (s) setShapes(s);
      else setFailed(true);
    });
    return () => {
      live = false;
    };
  }, [shapes]);
  return { shapes, failed };
}
