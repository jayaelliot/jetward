import { describe, expect, it } from "vitest";
import { type LiveFix, withLive } from "../src/live.ts";
import { emptyTimes } from "../src/types.ts";
import type { FlightView } from "../src/view.ts";

const T0 = 1_800_000_000; // epoch s: take-off

function view(over: Partial<FlightView> = {}): FlightView {
  const times = emptyTimes();
  times.gateDep = { scheduled: T0 - 600, actual: T0 - 600 };
  times.rwyDep = { scheduled: T0, actual: T0 };
  times.rwyArr = { scheduled: T0 + 3600 };
  times.gateArr = { scheduled: T0 + 4200 };
  return {
    id: "f1",
    etag: "1.1",
    label: "KL 1001",
    marketing: null,
    carrier: "KL",
    number: "1001",
    depDate: "2027-01-15",
    origin: { iata: "AMS", tz: "Europe/Amsterdam", lat: 52.3, lon: 4.76 },
    dest: { iata: "LHR", tz: "Europe/London", lat: 51.47, lon: -0.45 },
    state: {
      status: "departed",
      times,
      depTerminal: null,
      depGate: null,
      arrTerminal: null,
      arrGate: null,
      arrBelt: null,
      aircraftType: null,
      tail: "PH-BXA",
    },
    divertedTo: null,
    distanceKm: 370,
    inbound: null,
    adsb: null,
    lastCheckedAt: null,
    checkNowAt: null,
    manual: false,
    role: "traveller",
    booking: { seat: null, cabin: null, reason: null, notes: null, pnr: null },
    fieldTimes: {},
    createdAt: 0,
    ...over,
  };
}

/** A live fix `atS` seconds (epoch) with a recognisable position. */
const fix = (atS: number, over: Partial<LiveFix> = {}): LiveFix => ({
  at: atS * 1000,
  lat: 52 - (atS - T0) / 10_000,
  lon: 3 - (atS - T0) / 10_000,
  altFt: 30000,
  onGround: false,
  gsKt: 450,
  trackDeg: 270,
  rateFpm: 0,
  mach: 0.7,
  navAltFt: 30000,
  squawk: "1234",
  emergency: "none",
  ...over,
});

const storedFix = (at: number) => ({
  lat: 52.2,
  lon: 4,
  at,
  gsKt: 300,
  trackDeg: 280,
  altFt: 10000,
  onGround: false,
});

describe("withLive", () => {
  it("returns the same flight for no fixes", () => {
    const f = view();
    expect(withLive(f, [])).toBe(f);
  });

  it("a newer live fix becomes the last fix, with the vertical rate", () => {
    const f = view({
      adsb: { takeoffAt: T0, landedAt: null, lastFix: storedFix(T0 + 300) },
    });
    const out = withLive(f, [fix(T0 + 400, { rateFpm: -64 })]);
    expect(out.adsb?.lastFix).toMatchObject({
      at: T0 + 400,
      gsKt: 450,
      altFt: 30000,
      rateFpm: -64,
    });
    expect(out.adsb?.takeoffAt).toBe(T0);
    expect(f.adsb?.lastFix?.at).toBe(T0 + 300); // the input is untouched
  });

  it("an older or equal live fix leaves the last fix alone", () => {
    const f = view({
      adsb: { takeoffAt: T0, landedAt: null, lastFix: storedFix(T0 + 300) },
    });
    expect(withLive(f, [fix(T0 + 200)]).adsb?.lastFix).toBe(f.adsb?.lastFix);
    expect(withLive(f, [fix(T0 + 300)]).adsb?.lastFix).toBe(f.adsb?.lastFix);
  });

  it("starts a track from nothing and appends only fixes newer than the last point", () => {
    const f = view({ adsb: { takeoffAt: T0, landedAt: null, lastFix: null } });
    const first = withLive(f, [fix(T0 + 100), fix(T0 + 115)]);
    expect(first.track?.t0).toBe(T0 + 100);
    expect(first.track?.pts.map((p) => p[0])).toEqual([0, 15]);
    expect(first.track?.src).toBe("adsb");

    // A stored track: points at or before its last one are not added again.
    const stored = view({
      adsb: { takeoffAt: T0, landedAt: null, lastFix: storedFix(T0 + 100) },
      track: {
        t0: T0,
        pts: [
          [0, 52, 4, 0],
          [100, 52.1, 3.9, 20000],
        ],
        src: "adsb",
      },
    });
    const out = withLive(stored, [fix(T0 + 90), fix(T0 + 100), fix(T0 + 130), fix(T0 + 145)]);
    expect(out.track?.pts.map((p) => p[0])).toEqual([0, 100, 130, 145]);
    expect(out.track?.pts[2]).toEqual([130, 51.987, 2.987, 30000]);
    // Merging again with what is already there adds nothing new.
    expect(withLive(out, [fix(T0 + 130), fix(T0 + 145)]).track?.pts).toHaveLength(4);
  });

  it("keeps ground fixes and fixes before our take-off out of the track", () => {
    const f = view({ adsb: { takeoffAt: T0, landedAt: null, lastFix: null } });
    const out = withLive(f, [fix(T0 - 600), fix(T0 + 10, { onGround: true }), fix(T0 + 60)]);
    expect(out.track?.pts).toHaveLength(1);
    expect(out.track?.t0).toBe(T0 + 60);
  });

  it("before take-off the fix is the inbound aircraft's: last fix yes, track no", () => {
    const times = emptyTimes();
    times.gateDep = { scheduled: T0 + 3600 };
    const f = view({
      state: { ...view().state, status: "scheduled", times },
    });
    const out = withLive(f, [fix(T0)]);
    expect(out.adsb?.lastFix?.at).toBe(T0);
    expect(out.track).toBeUndefined();
  });

  it("returns a landed flight as it is", () => {
    const times = emptyTimes();
    times.rwyArr = { actual: T0 + 3000 };
    const landed = view({ state: { ...view().state, status: "landed", times } });
    expect(withLive(landed, [fix(T0 + 3100)])).toBe(landed);
    const arrived = view({ state: { ...view().state, status: "arrived" } });
    expect(withLive(arrived, [fix(T0 + 100)])).toBe(arrived);
    const cancelled = view({ state: { ...view().state, status: "cancelled" } });
    expect(withLive(cancelled, [fix(T0 + 100)])).toBe(cancelled);
  });

  it("works on a friend's flight (no adsb, no track)", () => {
    const f = view(); // status departed, rwyDep actual, adsb null
    const out = withLive(f, [fix(T0 + 100)]);
    expect(out.adsb).toMatchObject({ takeoffAt: null, lastFix: { at: T0 + 100 } });
    expect(out.track?.pts).toHaveLength(1);
  });
});
