// Airport detail data for the stage: the runway, navaid, gate and airport-tag files are fetched
// the first time the map is close enough and a switch shows them. Split out of stage-engine.ts;
// the engine passes in how to update a map source and whether it has been destroyed.
import { airportsFull, allAirports, loadAirports } from "../ref/airports.ts";
import { loadGates } from "../ref/gates.ts";
import { loadNavaids } from "../ref/navaids.ts";
import { loadRunways } from "../ref/runways.ts";
import type { DetailPrefs } from "./airport-detail.ts";
import {
  AIRPORT_TAG_SOURCE,
  airportTagCollection,
  GATE_SOURCE,
  gateCollection,
  NAVAID_SOURCE,
  navaidCollection,
  type PointCollection,
  RUNWAY_SOURCE,
  runwayEndCollection,
  ZOOM,
} from "./airport-layers.ts";

/** After a failed fetch of the runway or navaid file, wait this long before asking again. */
const REF_RETRY_MS = 15_000;

/** Where one file's fetch stands. */
export interface LoadState {
  loaded: boolean;
  loading: boolean;
  /** Ms timestamp; no new fetch before it. */
  retryAt: number;
}

export interface AirportDataInput {
  zoom: number;
  want: Pick<DetailPrefs, "vor" | "ndb" | "tags" | "runways" | "gates">;
  now: number;
  navaids: LoadState;
  /** `fromSeed`: the tags were built from the 9-airport seed because the bundle failed. */
  tags: LoadState & { fromSeed: boolean };
  runways: LoadState;
  gates: LoadState;
}

/**
 * Which files to fetch now. Only what a switch is showing, from the zoom where it draws; never one
 * that is loaded or loading, nor before its retry time. A tag set built from the seed is rebuilt
 * once the bundle arrives.
 */
export function airportDataDue(i: AirportDataInput): {
  navaids: boolean;
  tags: boolean;
  runways: boolean;
  gates: boolean;
} {
  return {
    navaids:
      (i.want.vor || i.want.ndb) &&
      i.zoom >= ZOOM.navaidLoad &&
      !i.navaids.loaded &&
      !i.navaids.loading &&
      i.now >= i.navaids.retryAt,
    tags:
      i.want.tags &&
      i.zoom >= ZOOM.airportTag &&
      (!i.tags.loaded || i.tags.fromSeed) &&
      !i.tags.loading &&
      i.now >= i.tags.retryAt,
    runways:
      i.want.runways &&
      i.zoom >= ZOOM.runwayLoad &&
      !i.runways.loaded &&
      !i.runways.loading &&
      i.now >= i.runways.retryAt,
    gates:
      i.want.gates &&
      i.zoom >= ZOOM.gateLoad &&
      !i.gates.loaded &&
      !i.gates.loading &&
      i.now >= i.gates.retryAt,
  };
}

export interface AirportDataDeps {
  /** Replace the data of a GeoJSON source on the map (a no-op while there is no map). */
  setSource(id: string, fc: unknown): void;
  /** The stage has been destroyed: files that arrive late are kept but not painted. */
  destroyed(): boolean;
}

export interface AirportData {
  /** Start whichever fetches are due at this zoom with these switches. */
  load(zoom: number, want: AirportDataInput["want"]): void;
  /** What has been fetched so far (null: not yet), for sources added after the fetch. */
  current(): {
    runways: PointCollection<{ ident: string; hdg: number; rot: number }> | null;
    navaids: PointCollection<{ ident: string; kind: string }> | null;
    tags: PointCollection<{ iata: string }> | null;
    gates: PointCollection<{ ref: string }> | null;
  };
}

export function createAirportData(deps: AirportDataDeps): AirportData {
  let runwayFc: PointCollection<{ ident: string; hdg: number; rot: number }> | null = null;
  let navaidFc: PointCollection<{ ident: string; kind: string }> | null = null;
  let tagFc: PointCollection<{ iata: string }> | null = null;
  let gateFc: PointCollection<{ ref: string }> | null = null;
  let gatesLoading = false;
  let gatesRetryAt = 0;
  let tagsLoading = false;
  let tagsRetryAt = 0;
  let runwaysRetryAt = 0;
  let navaidsRetryAt = 0;
  let runwaysLoading = false;
  let navaidsLoading = false;

  return {
    load(z, want) {
      const now = Date.now();
      const due = airportDataDue({
        zoom: z,
        want,
        now,
        navaids: { loaded: !!navaidFc, loading: navaidsLoading, retryAt: navaidsRetryAt },
        tags: {
          loaded: !!tagFc,
          loading: tagsLoading,
          retryAt: tagsRetryAt,
          fromSeed: tagFc !== null && !airportsFull(),
        },
        runways: { loaded: !!runwayFc, loading: runwaysLoading, retryAt: runwaysRetryAt },
        gates: { loaded: !!gateFc, loading: gatesLoading, retryAt: gatesRetryAt },
      });
      if (due.navaids) {
        navaidsLoading = true;
        loadNavaids()
          .then((rows) => {
            navaidFc = navaidCollection(rows);
            if (!deps.destroyed()) deps.setSource(NAVAID_SOURCE, navaidFc);
          })
          .catch(() => {
            navaidsRetryAt = Date.now() + REF_RETRY_MS;
          })
          .finally(() => {
            navaidsLoading = false;
          });
      }
      if (due.tags) {
        tagsLoading = true;
        loadAirports()
          .then(() => {
            tagFc = airportTagCollection(allAirports());
            if (!airportsFull()) tagsRetryAt = Date.now() + REF_RETRY_MS;
            if (!deps.destroyed()) deps.setSource(AIRPORT_TAG_SOURCE, tagFc);
          })
          .finally(() => {
            tagsLoading = false;
          });
      }
      if (due.runways) {
        runwaysLoading = true;
        loadRunways()
          .then((rows) => {
            runwayFc = runwayEndCollection(rows);
            if (!deps.destroyed()) deps.setSource(RUNWAY_SOURCE, runwayFc);
          })
          .catch(() => {
            runwaysRetryAt = Date.now() + REF_RETRY_MS;
          })
          .finally(() => {
            runwaysLoading = false;
          });
      }
      if (due.gates) {
        gatesLoading = true;
        loadGates()
          .then((rows) => {
            gateFc = gateCollection(rows);
            if (!deps.destroyed()) deps.setSource(GATE_SOURCE, gateFc);
          })
          .catch(() => {
            gatesRetryAt = Date.now() + REF_RETRY_MS;
          })
          .finally(() => {
            gatesLoading = false;
          });
      }
    },
    current: () => ({ runways: runwayFc, navaids: navaidFc, tags: tagFc, gates: gateFc }),
  };
}
