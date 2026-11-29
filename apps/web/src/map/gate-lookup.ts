// Gate lookup for the stage: the flight's gates are found among the basemap tiles' gate
// features. Split out of stage-engine.ts; the candidate cache, the found-gate map and the
// highlight redraw stay with the engine's closure.
import type { Map as MapLibreMap } from "maplibre-gl";
import { type GateCandidate, type GateTarget, nearestGate } from "./airport-layers.ts";

/** The part of a map feature the collector reads (a MapLibre feature fits). */
export interface GateFeatureLike {
  properties?: Record<string, unknown> | null;
  geometry: { type: string; coordinates?: unknown };
}

/** Named point features become candidates, in the order given. */
export function collectGateCandidates(features: Iterable<GateFeatureLike>): GateCandidate[] {
  const out: GateCandidate[] = [];
  for (const f of features) {
    const ref = f.properties?.ref;
    const g = f.geometry;
    if (typeof ref === "string" && g.type === "Point") {
      const c = g.coordinates as number[];
      out.push({
        ref,
        lon: c[0] as number,
        lat: c[1] as number,
      });
    }
  }
  return out;
}

/** Read the gates among the loaded tiles of the basemap's vector source. */
export function queryGateCandidates(
  map: Pick<MapLibreMap, "querySourceFeatures">,
  sourceId: string,
): GateCandidate[] {
  return collectGateCandidates(
    map.querySourceFeatures(sourceId, {
      sourceLayer: "aeroway",
      filter: ["==", ["get", "class"], "gate"],
    }),
  );
}

/**
 * Find each target not yet found: the candidate with that name nearest its airport, within 3 km.
 * Adds the hits to `found` (keyed by target) and says whether any were added.
 */
export function findGates(
  candidates: readonly GateCandidate[],
  targets: readonly GateTarget[],
  found: Map<string, GateCandidate>,
): boolean {
  let changed = false;
  for (const t of targets) {
    if (found.has(t.key)) continue;
    const hit = nearestGate(candidates, t.gate, t);
    if (hit) {
      found.set(t.key, hit);
      changed = true;
    }
  }
  return changed;
}
