import { useEffect, useState } from "preact/hooks";
import { type LandPaths, landPaths } from "./route-map.ts";

/**
 * The bundled Natural Earth 110 m land (/map/land-110m.json, precached by the service worker, so
 * it loads offline), turned into SVG paths once per session.
 */
let cached: LandPaths | null = null;
let pending: Promise<LandPaths | null> | null = null;

export function loadLand(): Promise<LandPaths | null> {
  if (cached) return Promise.resolve(cached);
  pending ??= fetch("/map/land-110m.json")
    .then((r) => (r.ok ? r.json() : null))
    .then((geo) => {
      cached = geo ? landPaths(geo) : null;
      if (!cached) pending = null;
      return cached;
    })
    .catch(() => {
      pending = null;
      return null;
    });
  return pending;
}

/** The land paths, or null while they load (the map shows sea, arcs and airports meanwhile). */
export function useLand(): LandPaths | null {
  const [land, setLand] = useState(cached);
  useEffect(() => {
    if (land) return;
    let live = true;
    void loadLand().then((l) => {
      if (live && l) setLand(l);
    });
    return () => {
      live = false;
    };
  }, [land]);
  return land;
}
