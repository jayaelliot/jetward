import { describe, expect, it } from "vitest";
import { type AirportDataInput, airportDataDue } from "../../src/map/airport-data.ts";

// Written with the extraction (the engine-level behaviour is pinned by stage-engine.test.ts).
const idle = { loaded: false, loading: false, retryAt: 0 };
const base: AirportDataInput = {
  zoom: 20,
  want: { vor: true, ndb: true, tags: true, runways: true, gates: true },
  now: 1000,
  navaids: idle,
  tags: { ...idle, fromSeed: false },
  runways: idle,
  gates: idle,
};
const due = (over: Partial<AirportDataInput>) => airportDataDue({ ...base, ...over });
const none = { navaids: false, tags: false, runways: false, gates: false };

describe("airportDataDue", () => {
  it("fetches everything shown when close enough", () => {
    expect(due({})).toEqual({ navaids: true, tags: true, runways: true, gates: true });
  });

  it("fetches nothing with every switch off", () => {
    expect(
      due({ want: { vor: false, ndb: false, tags: false, runways: false, gates: false } }),
    ).toEqual(none);
  });

  it("starts each file at its own zoom", () => {
    expect(due({ zoom: 7.99 })).toEqual(none);
    expect(due({ zoom: 8 })).toEqual({ ...none, navaids: true });
    expect(due({ zoom: 8.99 }).tags).toBe(false);
    expect(due({ zoom: 9 })).toEqual({ ...none, navaids: true, tags: true });
    expect(due({ zoom: 9.49 }).runways).toBe(false);
    expect(due({ zoom: 9.5 }).runways).toBe(true);
    expect(due({ zoom: 10.49 }).gates).toBe(false);
    expect(due({ zoom: 10.5 }).gates).toBe(true);
  });

  it("fetches the gate file only while the gate switch is on", () => {
    expect(due({ want: { ...base.want, gates: false } }).gates).toBe(false);
    expect(due({}).gates).toBe(true);
  });

  it("fetches the navaid file for either the VOR or the minor-beacon switch", () => {
    const off = { vor: false, ndb: false, tags: false, runways: false, gates: false };
    expect(due({ want: { ...off, vor: true } }).navaids).toBe(true);
    expect(due({ want: { ...off, ndb: true } }).navaids).toBe(true);
    expect(due({ want: off }).navaids).toBe(false);
  });

  it("skips files that are loaded or loading", () => {
    const loaded = { loaded: true, loading: false, retryAt: 0 };
    const loading = { loaded: false, loading: true, retryAt: 0 };
    expect(
      due({
        navaids: loaded,
        runways: loading,
        gates: loaded,
        tags: { ...loaded, fromSeed: false },
      }),
    ).toEqual(none);
  });

  it("rebuilds seed tags, but not while loading", () => {
    const seeded = { loaded: true, loading: false, retryAt: 0, fromSeed: true };
    expect(due({ tags: seeded }).tags).toBe(true);
    expect(due({ tags: { ...seeded, loading: true } }).tags).toBe(false);
  });

  it("waits until the retry time, inclusive", () => {
    const wait = { loaded: false, loading: false, retryAt: 1001 };
    expect(
      due({ navaids: wait, runways: wait, gates: wait, tags: { ...wait, fromSeed: false } }),
    ).toEqual(none);
    const ready = { ...wait, retryAt: 1000 };
    expect(
      due({ navaids: ready, runways: ready, gates: ready, tags: { ...ready, fromSeed: false } }),
    ).toEqual({
      navaids: true,
      tags: true,
      runways: true,
      gates: true,
    });
  });
});
