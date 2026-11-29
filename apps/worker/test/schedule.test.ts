import { describe, expect, it } from "vitest";
import { detect } from "../src/adsb/detect.ts";
import { HEALTH, initialHealth, mayRequest, nextRequestAt, record } from "../src/adsb/health.ts";
import { mayCall, modeFor } from "../src/poll/budget.ts";
import {
  nextAdsbCheck,
  nextInboundLookup,
  nextStatusPoll,
  nextTimedAlert,
  statusStages,
} from "../src/poll/schedule.ts";
import { ac, klState, T0 } from "./fakes.ts";

const H = 3600;
const M = 60;
const normal = { mode: "normal" as const, adsbFallback: false };

describe("poll schedule", () => {
  it("normal plan: T-24h, T-6h, T-3h, every 20 min in the last 2 h, 2 around arrival", () => {
    const stages = statusStages(klState(), normal).map((t) => t - T0);
    expect(stages).toEqual([
      -24 * H,
      -6 * H,
      -3 * H,
      -120 * M,
      -100 * M,
      -80 * M,
      -60 * M,
      -40 * M,
      -20 * M,
      900 + 45 * M, // only if no takeoff has been seen by then
      5100 + 5 * M,
      5100 + 30 * M,
    ]);
    // 11 calls × 2 units + add lookup + 2 inbound lookups = 28 units; the "where is
    // it" poll is a 12th only for a flight whose takeoff nobody saw.
    expect((stages.length - 1) * 2 + 2 + 4).toBe(28);
  });

  it("lean plan stretches the 2nd hour and drops the 2nd arrival poll, never the last hour", () => {
    const stages = statusStages(klState(), { mode: "lean", adsbFallback: false }).map(
      (t) => t - T0,
    );
    expect(stages).toEqual([
      -24 * H,
      -6 * H,
      -3 * H,
      -120 * M,
      -80 * M,
      -60 * M,
      -40 * M,
      -20 * M,
      5100 + 5 * M,
    ]);
  });

  it("ADS-B fallback keeps both arrival polls (landed comes from them)", () => {
    const stages = statusStages(klState(), { mode: "lean", adsbFallback: true });
    expect(stages.at(-1)).toBe(T0 + 5100 + 30 * M);
  });

  it("emergency (100 %): only within 3 h of departure, no arrival polls", () => {
    const stages = statusStages(klState(), { mode: "emergency", adsbFallback: false }).map(
      (t) => t - T0,
    );
    expect(stages).toEqual([-3 * H, -120 * M, -80 * M, -60 * M, -40 * M, -20 * M]);
  });

  it("a delay moves the remaining polls", () => {
    const delayed = klState();
    delayed.times.gateDep.estimated = T0 + H;
    expect(nextStatusPoll(delayed, T0 - 70 * M, T0 - 61 * M, normal)).toBe(T0 + H - 120 * M);
  });

  it("a flight added at T-5h is not polled for the past T-24h/T-6h stages", () => {
    expect(nextStatusPoll(klState(), T0 - 5 * H, T0 - 5 * H + 60, normal)).toBe(T0 - 3 * H);
  });

  it("a missed stage is polled at once", () => {
    expect(nextStatusPoll(klState(), T0 - 4 * H, T0 - 90 * M, normal)).toBe(T0 - 90 * M);
  });

  it("stops after the arrival polls and for cancelled flights", () => {
    expect(nextStatusPoll(klState(), T0 + 5100 + 30 * M, T0 + 3 * H, normal)).toBeNull();
    expect(nextStatusPoll(klState({ status: "cancelled" }), null, T0, normal)).toBeNull();
  });

  it("inbound lookups at T-24h and T-6h, once if added late, never after departure", () => {
    expect(nextInboundLookup(klState(), null, T0 - 30 * H)).toBe(T0 - 24 * H);
    expect(nextInboundLookup(klState(), T0 - 24 * H, T0 - 20 * H)).toBe(T0 - 6 * H);
    expect(nextInboundLookup(klState(), null, T0 - 2 * H)).toBe(T0 - 2 * H);
    expect(nextInboundLookup(klState(), T0 - 2 * H, T0 - H)).toBeNull();
  });

  it("ADS-B every 2 min around takeoff until it is seen", () => {
    const s = klState();
    // Parked at the origin already: nothing to watch until the take-off window.
    expect(nextAdsbCheck(s, null, T0 - 3 * H, null, null, true)).toBe(T0 + 900 - 5 * M);
    expect(nextAdsbCheck(s, T0 + 900, T0 + 900, null)).toBe(T0 + 900 + 2 * M);
  });

  it("watches the aircraft from 3 h before take-off, every 10 min, tail only (idea A)", () => {
    const s = klState();
    const takeoff = T0 + 900;
    expect(nextAdsbCheck(s, null, T0 - 5 * H, null)).toBe(takeoff - 3 * H);
    expect(nextAdsbCheck(s, takeoff - 2 * H, takeoff - 2 * H, null)).toBe(takeoff - 110 * M);
    // The last slow check before the take-off window hands over to the 2-min rhythm.
    expect(nextAdsbCheck(s, takeoff - 8 * M, takeoff - 8 * M, null)).toBe(takeoff - 5 * M);
    // Without a tail there is nothing to look up before our own flight flies.
    const noTail = klState();
    noTail.tail = null;
    expect(nextAdsbCheck(noTail, null, T0 - 5 * H, null)).toBe(takeoff - 5 * M);
  });

  it("in the ADS-B fallback a flight in its window is still checked, at the probe pace", () => {
    const s = klState();
    let h = initialHealth();
    for (let i = 0; i < 6; i++) h = record(h, "failed", T0 - 2 * H + i * 400);
    expect(h.fallback).toBe(true);
    // The probe the health rules allow must be scheduled, or the fallback never ends.
    const at = nextAdsbCheck(s, null, T0 + 900, nextRequestAt(h));
    expect(at).not.toBeNull();
    expect(mayRequest(h, at ?? 0)).toBe(true);
    // Never before the next probe is allowed.
    const soon = { ...h, lastProbeAt: T0 + 800, backoffUntil: null };
    expect(nextAdsbCheck(s, null, T0 + 900, nextRequestAt(soon))).toBe(
      T0 + 800 + HEALTH.probeEvery,
    );
  });

  it("no 1-h-before-arrival wake-up for a flight under 90 min", () => {
    // KL 1521 AMS-LHR: takeoff T0+15 min, landing T0+75 min = 60 min in the air.
    expect(nextTimedAlert(klState(), false, T0 - H)).toBeNull();
    expect(nextTimedAlert(klState(), false, T0 + 1600)).toBeNull();
    const long = klState({
      times: {
        gateDep: { scheduled: T0 },
        rwyDep: { scheduled: T0 + 900 },
        rwyArr: { scheduled: T0 + 4 * H },
        gateArr: { scheduled: T0 + 4 * H + 600 },
      },
    });
    expect(nextTimedAlert(long, false, T0 - H)).toBe(T0 + 3 * H + 600);
    expect(nextTimedAlert(long, true, T0 - H)).toBeNull();
  });
});

describe("unit budget", () => {
  it("modes at 90 % and 100 %", () => {
    expect(modeFor(359, 400)).toBe("normal");
    expect(modeFor(360, 400)).toBe("lean");
    expect(modeFor(400, 400)).toBe("emergency");
  });
  it("never overshoots; at 100 % only flights within 3 h", () => {
    const b = { period: "2026-11", used: 398, limit: 400, pct: 0.995, mode: "lean" as const };
    expect(mayCall(b, 2, "t24", 20 * H)).toBe(true);
    expect(mayCall({ ...b, used: 399 }, 2, "add", null)).toBe(false);
    expect(mayCall(b, 2, "check_now", H)).toBe(false);
    const e = { ...b, used: 400, limit: 500, mode: "emergency" as const };
    expect(mayCall(e, 2, "status", 2 * H)).toBe(true);
    expect(mayCall(e, 2, "status", 5 * H)).toBe(false);
  });
});

describe("ADS-B detection", () => {
  const origin = { lat: 52.3086, lon: 4.7639 };
  const dest = { lat: 51.47, lon: -0.4543 };
  it("took off: airborne near the origin, moving away; back-dated by distance", () => {
    const m = detect({
      aircraft: ac({
        lat: 52.2,
        lon: 4.5,
        onGround: false,
        altFt: 4000,
        gsKt: 250,
        trackDeg: 240,
        rateFpm: 2000,
      }),
      origin,
      dest,
      now: 10_000,
      memory: {},
    });
    expect(m.takeoffAt).toBeGreaterThan(10_000 - 300);
    expect(m.takeoffAt).toBeLessThan(10_000);
  });
  it("the inbound leg descending into our origin is not our takeoff", () => {
    const m = detect({
      aircraft: ac({
        lat: 52.6,
        lon: 5.4,
        onGround: false,
        altFt: 6000,
        gsKt: 220,
        trackDeg: 230,
        rateFpm: -1200,
      }),
      origin,
      dest,
      now: 10_000,
      memory: {},
    });
    expect(m.takeoffAt).toBeUndefined();
  });
  it("landed: on the ground at the destination after takeoff", () => {
    const m = detect({
      aircraft: ac({ lat: 51.47, lon: -0.46, onGround: true, gsKt: 30 }),
      origin,
      dest,
      now: 20_000,
      memory: { takeoffAt: 15_000 },
    });
    expect(m.landedAt).toBe(19_999);
  });
  it("landed: vanished low near the destination", () => {
    const m = detect({
      aircraft: null,
      origin,
      dest,
      now: 20_000,
      memory: {
        takeoffAt: 15_000,
        lastFix: {
          lat: 51.5,
          lon: -0.3,
          at: 19_600,
          gsKt: 150,
          trackDeg: 270,
          altFt: 2500,
          onGround: false,
        },
      },
    });
    expect(m.landedAt).toBe(19_660);
  });
});

describe("adsb.lol health", () => {
  it("backs off on 429 and switches to the fallback after sustained failures", () => {
    let h = record(initialHealth(), "rate_limited", 0);
    expect(mayRequest(h, 60)).toBe(false);
    expect(mayRequest(h, HEALTH.backoff429)).toBe(true);
    for (let i = 1; i <= 5; i++) h = record(h, "failed", i * 400);
    expect(h.fallback).toBe(true);
    expect(mayRequest(h, 2000 + 60)).toBe(false);
    expect(mayRequest(h, 2000 + HEALTH.probeEvery)).toBe(true);
    h = record(h, "ok", 4000);
    expect(h.fallback).toBe(false);
  });
});
