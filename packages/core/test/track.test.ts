import { describe, expect, it } from "vitest";
import { beforeArrivalDueAt, detectChanges, type NotifiedState } from "../src/alerts.ts";
import { CONFIG } from "../src/config.ts";
import { distanceKm } from "../src/geo.ts";
import { flightPhase } from "../src/phase.ts";
import { adsbArrivalEstimate, encodeTrack, landingFromFix, trackFixes } from "../src/track.ts";
import type { FlightState } from "../src/types.ts";

const HKG = { lat: 22.308, lon: 113.9185 };
const NOW = 1_794_200_000;
const KT = 1.852 / 3600;

describe("adsbArrivalEstimate", () => {
  it("is remaining distance ÷ ground speed plus the approach allowance", () => {
    const fix = { lat: 18.5, lon: 117.5, at: NOW - 60, gsKt: 480, onGround: false };
    const km = distanceKm(fix, HKG);
    expect(km).toBeGreaterThan(CONFIG.track.approachKm);
    const want = fix.at + km / (480 * KT) + CONFIG.track.approachAllowance;
    expect(adsbArrivalEstimate(fix, HKG, NOW)).toBe(Math.round(want));
  });

  it("shrinks the allowance close in", () => {
    const fix = { lat: 22.5, lon: 114.4, at: NOW, gsKt: 200, onGround: false };
    const km = distanceKm(fix, HKG);
    const est = adsbArrivalEstimate(fix, HKG, NOW) ?? 0;
    const bare = NOW + km / (200 * KT);
    expect(est - bare).toBeLessThan(CONFIG.track.approachAllowance * (km / 100));
    expect(est - bare).toBeGreaterThan(0);
  });

  it("needs a fresh airborne fix with a real ground speed", () => {
    const fix = { lat: 18.5, lon: 117.5, at: NOW, gsKt: 480, onGround: false };
    expect(adsbArrivalEstimate(null, HKG, NOW)).toBeNull();
    expect(adsbArrivalEstimate({ ...fix, at: NOW - 11 * 60 }, HKG, NOW)).toBeNull();
    expect(adsbArrivalEstimate({ ...fix, at: NOW - 9 * 60 }, HKG, NOW)).not.toBeNull();
    expect(adsbArrivalEstimate({ ...fix, onGround: true }, HKG, NOW)).toBeNull();
    expect(adsbArrivalEstimate({ ...fix, gsKt: 60 }, HKG, NOW)).toBeNull();
    expect(adsbArrivalEstimate({ ...fix, gsKt: null }, HKG, NOW)).toBeNull();
  });
});

describe("track encoding", () => {
  it("round-trips with times after t0, 5 decimals and whole feet", () => {
    const t = encodeTrack(
      [
        { at: NOW, lat: 22.3081234, lon: 113.9184567, altFt: 1012.4 },
        { at: NOW + 300, lat: 21.1, lon: -179.999994, altFt: null },
      ],
      "adsb",
    );
    expect(t).toEqual({
      t0: NOW,
      pts: [
        [0, 22.30812, 113.91846, 1012],
        [300, 21.1, -179.99999, null],
      ],
      src: "adsb",
    });
    expect(trackFixes(t).map((f) => f.at)).toEqual([NOW, NOW + 300]);
  });
});

/** A 3 h flight scheduled to land at 06:05 HKT (22:05Z) that is running 37 min early. */
function earlyFlight(): FlightState {
  const arr = NOW + 2 * 3600;
  return {
    status: "departed",
    times: {
      gateDep: { scheduled: arr - 3 * 3600 - 900, actual: arr - 3 * 3600 - 900 },
      rwyDep: { scheduled: arr - 3 * 3600, actual: arr - 3 * 3600 - 600 },
      rwyArr: { scheduled: arr - 600 },
      gateArr: { scheduled: arr },
    },
    depTerminal: null,
    depGate: null,
    arrTerminal: null,
    arrGate: null,
    arrBelt: null,
    aircraftType: "A321",
    tail: "B-XXX",
  };
}

const notified = (s: FlightState): NotifiedState => ({
  status: s.status,
  dep: s.times.gateDep.scheduled ?? null,
  arr: s.times.gateArr.scheduled ?? null,
  depGate: null,
  depTerminal: null,
  arrBelt: null,
  tookOff: true,
  landed: false,
  beforeArrivalSent: false,
  inboundLate: null,
});

describe("'lands in about 1 h' from the ADS-B estimate", () => {
  const ctx = {
    originIata: "DPS",
    destIata: "HKG",
    originTz: "Asia/Makassar",
    destTz: "Asia/Hong_Kong",
  };

  it("comes early, with the estimated time, when the plane is early", () => {
    const s = earlyFlight();
    const est = NOW + 2 * 3600 - 37 * 60; // lands 37 min before the scheduled gate time
    expect(beforeArrivalDueAt(s, est)).toBe(est - 3600);
    expect(beforeArrivalDueAt(s)).toBe(NOW + 3600);
    const at = est - 3600;
    const { changes } = detectChanges(notified(s), s, { ...ctx, now: at, adsbArrival: est });
    const before = changes.find((c) => c.kind === "before_arrival");
    expect(before?.text).toBe(
      `lands in about 1 h, ${new Date(est * 1000).toLocaleTimeString("en-GB", {
        timeZone: "Asia/Hong_Kong",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      })} HKG`,
    );
    // Without the estimate the same moment is too early for the alert.
    expect(
      detectChanges(notified(s), s, { ...ctx, now: at }).changes.some(
        (c) => c.kind === "before_arrival",
      ),
    ).toBe(false);
  });

  it("keeps the 90-minute rule on the schedule, not the estimate", () => {
    const s = earlyFlight();
    // The estimate alone would make it a short flight; it still gets its alert.
    const takeoff = s.times.rwyDep.actual ?? 0;
    expect(beforeArrivalDueAt(s, takeoff + 80 * 60)).toBe(takeoff + 20 * 60);
  });
});

describe("landingFromFix", () => {
  // The last fix of an invented flight, 300 km short of Bali, 2027-01-20.
  const DPS = { lat: -8.748169, lon: 115.167 };
  const fix = {
    lat: -7.038531,
    lon: 113.120989,
    at: 1_800_443_970,
    gsKt: 442.8,
    trackDeg: 130.3,
    altFt: 38000,
    onGround: false,
  };

  it("evaluates at the fix's own time, however old it is", () => {
    const at = landingFromFix(fix, DPS) ?? 0;
    // About 11:49Z.
    expect(Math.abs(at - 1_800_445_744)).toBeLessThan(120);
    expect(adsbArrivalEstimate(fix, DPS, fix.at + 60)).toBe(at);
    expect(adsbArrivalEstimate(fix, DPS, fix.at + 3600)).toBeNull(); // stale for the live alert
  });

  it("needs an airborne fix with a real ground speed", () => {
    expect(landingFromFix({ ...fix, onGround: true }, DPS)).toBeNull();
    expect(landingFromFix({ ...fix, gsKt: 80 }, DPS)).toBeNull();
    expect(landingFromFix({ ...fix, gsKt: null }, DPS)).toBeNull();
  });
});

describe("an estimated landing", () => {
  const ctx = {
    originIata: "HKG",
    destIata: "DPS",
    originTz: "Asia/Hong_Kong",
    destTz: "Asia/Makassar",
  };
  const landedState = (): FlightState => {
    const s = earlyFlight();
    return { ...s, status: "landed", times: { ...s.times, rwyArr: { actual: NOW + 3600 } } };
  };

  it("says 'about' for an estimate, not for a real landing", () => {
    const s = landedState();
    const real = detectChanges(notified(s), s, { ...ctx, now: NOW + 3700 }).changes;
    expect(real.find((c) => c.kind === "landed")?.text).toMatch(/^landed \d\d:\d\d DPS$/);
    const guess = detectChanges(notified(s), s, {
      ...ctx,
      now: NOW + 3700,
      landingEstimated: true,
    }).changes;
    expect(guess.find((c) => c.kind === "landed")?.text).toMatch(/^landed about \d\d:\d\d DPS$/);
  });

  it("is not pushed once it is more than 3 h old (a real landing still is, up to 6 h)", () => {
    const s = landedState();
    const now = NOW + 3600 + 4 * 3600;
    const guess = detectChanges(notified(s), s, { ...ctx, now, landingEstimated: true });
    expect(guess.changes.some((c) => c.kind === "landed")).toBe(false);
    expect(guess.next.landed).toBe(true); // still recorded, so it is never sent later
    const real = detectChanges(notified(s), s, { ...ctx, now });
    expect(real.changes.some((c) => c.kind === "landed")).toBe(true);
  });

  it("carries inferred on the landed phase", () => {
    const s = landedState();
    const base = { status: s.status, times: s.times };
    expect(flightPhase(base, NOW + 3700).inferred).toBeUndefined();
    const p = flightPhase({ ...base, landingEstimated: true }, NOW + 3700);
    expect(p.phase).toBe("landed");
    expect(p.inferred).toBe(true);
  });
});
