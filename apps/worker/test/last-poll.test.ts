import { env } from "cloudflare:workers";
import type { FlightState } from "@jetward/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AdsbAircraft } from "../src/adsb/adsblol.ts";
import { setTestDeps } from "../src/deps.ts";
import {
  ADSB,
  lastStatusStage,
  nextAdsbCheck,
  nextStatusPoll,
  statusStages,
} from "../src/poll/schedule.ts";
import { tick } from "../src/poll/tick.ts";
import { ac, FakeAdsb, FakeProvider, FakeTrace, klState, T0 } from "./fakes.ts";
import { db, owner, resetDb } from "./helpers.ts";

/**
 * A flight that took off and has no landing when the ADS-B window ends gets
 * one last provider status poll instead of silence. Units counted through the real poller.
 */
const M = 60;
const H = 3600;
const normal = { mode: "normal" as const, adsbFallback: false };

function airborne(over: Partial<FlightState> = {}): FlightState {
  return klState({
    status: "departed",
    times: {
      gateDep: { scheduled: T0, actual: T0 },
      rwyDep: { scheduled: T0 + 900, actual: T0 + 900 },
      rwyArr: { scheduled: T0 + 4500 },
      gateArr: { scheduled: T0 + 5100 },
    },
    ...over,
  });
}

describe("the last status poll (pure schedule)", () => {
  // ADS-B window ends at the scheduled landing + 40 min; the arrival polls are A+5 and A+30.
  const adsbEnd = T0 + 4500 + ADSB.arrUntil;
  const lastArrival = T0 + 5100 + 30 * M;

  it("a flight with a takeoff and no landing gets one stage after the last arrival poll", () => {
    const extra = lastStatusStage(airborne(), normal);
    expect(extra).not.toBeNull();
    expect(extra as number).toBeGreaterThan(adsbEnd);
    expect(extra as number).toBeGreaterThan(lastArrival + 5 * M);
    // The ADS-B step is already done by then.
    expect(nextAdsbCheck(airborne(), T0 + 3000, (extra as number) - 1, null)).toBeNull();
    // The list of regular stages is not touched.
    expect(statusStages(airborne(), normal)).toEqual([T0 + 5100 + 5 * M, lastArrival]);
  });

  it("is due after the arrival polls, and spent once it has been polled", () => {
    const s = airborne();
    const extra = lastStatusStage(s, normal) as number;
    // The A+30 poll happened: the extra one is still to do.
    expect(nextStatusPoll(s, lastArrival, lastArrival + 1, normal)).toBe(extra);
    // Done at its time: nothing more, ever.
    expect(nextStatusPoll(s, extra, extra + 1, normal)).toBeNull();
    expect(nextStatusPoll(s, extra + 5 * M, extra + 10 * H, normal)).toBeNull();
  });

  it("follows a live ADS-B estimate that is later than the schedule", () => {
    const late = T0 + 4500 + H;
    expect(lastStatusStage(airborne(), normal, late) as number).toBeGreaterThan(
      late + ADSB.arrUntil,
    );
  });

  it("not for a flight that landed, arrived, was cancelled or diverted", () => {
    const base = airborne();
    const withLanding = (rwy: number | null, gate: number | null): FlightState => ({
      ...base,
      times: {
        ...base.times,
        rwyArr: { ...base.times.rwyArr, ...(rwy != null ? { actual: rwy } : {}) },
        gateArr: { ...base.times.gateArr, ...(gate != null ? { actual: gate } : {}) },
      },
    });
    for (const s of [
      withLanding(T0 + 4400, null),
      withLanding(null, T0 + 5000),
      { ...base, status: "landed" as const },
      { ...base, status: "arrived" as const },
      { ...base, status: "cancelled" as const },
      { ...base, status: "diverted" as const },
    ]) {
      expect(lastStatusStage(s, normal)).toBeNull();
    }
  });

  it("not for a flight that has not taken off, and not in emergency mode", () => {
    expect(lastStatusStage(klState(), normal)).toBeNull();
    expect(lastStatusStage(airborne(), { mode: "emergency", adsbFallback: false })).toBeNull();
  });
});

/** The AeroDataBox requests (and so units) of one whole flight, through the real poller. */
describe("the last status poll through the poller (audit scenarios A, C, C2)", () => {
  let provider: FakeProvider;
  let adsb: FakeAdsb;
  const trace = new FakeTrace();
  beforeEach(async () => {
    await resetDb();
    provider = new FakeProvider();
    adsb = new FakeAdsb();
    setTestDeps({ provider, adsb: adsb.fn });
    const { client } = await owner();
    const look = await client.json<{ candidates: { id: string }[] }>("/api/flights/lookup", {
      query: "KL1521",
      date: "2026-12-03",
    });
    await client.json("/api/flights", { flightId: look.body.candidates[0]?.id, role: "traveller" });
  });
  afterEach(() => setTestDeps({}));

  interface Plan {
    /** The plane lands at this time (the provider reports it from then on, if `truthful`). */
    lands: number;
    /** ADS-B sees the plane until this time. */
    seenUntil: number;
    /** The provider tells the truth when asked; else it stays on `departed`. */
    truthful: boolean;
    /** The gate arrival comes this long after landing. */
    gateAfter: number;
  }

  function world(t: number, plan: Plan) {
    const gateAt = plan.lands + plan.gateAfter;
    const s = klState();
    if (t >= T0) s.times.gateDep = { scheduled: T0, actual: T0 };
    if (t >= T0 + 900) {
      s.status = "departed";
      s.times.rwyDep = { scheduled: T0 + 900, actual: T0 + 900 };
    }
    if (plan.truthful && t >= plan.lands) {
      s.status = "landed";
      s.times.rwyArr = { scheduled: T0 + 4500, actual: plan.lands };
    }
    if (plan.truthful && t >= gateAt) {
      s.status = "arrived";
      s.times.gateArr = { scheduled: T0 + 5100, actual: gateAt };
    }
    provider.state = s;

    const fly = (t - (T0 + 900)) / (plan.lands - (T0 + 900));
    const seen: AdsbAircraft[] = [];
    if (t < T0 + 900 && t >= T0 - 30 * M) seen.push(ac({ onGround: true, gsKt: 0 }));
    else if (t >= T0 + 900 && t <= plan.seenUntil) {
      if (t >= plan.lands) {
        seen.push(ac({ lat: 51.47, lon: -0.45, onGround: true, gsKt: 0, altFt: 0 }));
      } else {
        seen.push(
          ac({
            lat: 52.3 - 0.8 * fly,
            lon: 4.7 - 5.1 * fly,
            altFt: fly < 0.05 ? 3000 : 30000,
            onGround: false,
            gsKt: fly < 0.05 ? 200 : 450,
            trackDeg: 260,
            seenPos: 1,
          }),
        );
      }
    }
    adsb.see(...seen);
  }

  async function lifecycle(plan: Plan) {
    let t = T0 - 25 * H;
    let ticks = 0;
    while (t <= T0 + 12 * H && ticks++ < 3000) {
      world(t, plan);
      await tick(env, db(), { now: t, provider, adsb: adsb.fn, trace: trace.fn });
      const r = await db().first<{
        next_poll_at: number | null;
        next_adsb_at: number | null;
        next_track_at: number | null;
      }>("SELECT next_poll_at, next_adsb_at, next_track_at FROM flight");
      const due = [r?.next_poll_at, r?.next_adsb_at, r?.next_track_at].filter(
        (x): x is number => x != null,
      );
      if (due.length === 0) break;
      t = Math.max(t + M, Math.ceil(Math.min(...due) / M) * M);
    }
    const row = await db().first<{
      status: string;
      arr_rwy_act: number | null;
      last_polled_at: number | null;
      next_poll_at: number | null;
      next_adsb_at: number | null;
    }>("SELECT status, arr_rwy_act, last_polled_at, next_poll_at, next_adsb_at FROM flight");
    return { row, units: provider.requests * 2 };
  }

  it("A: on time, ADS-B sees the plane: 32 units, unchanged", async () => {
    const { row, units } = await lifecycle({
      lands: T0 + 4500,
      seenUntil: T0 + 6 * H,
      truthful: true,
      gateAfter: 20 * M,
    });
    expect(units).toBe(32);
    expect(row?.status).toBe("arrived");
  });

  it("C: ADS-B lost 20 min after takeoff, provider stale: one extra poll (+2 units), then an estimated landing", async () => {
    const { row, units } = await lifecycle({
      lands: T0 + 4500,
      seenUntil: T0 + 900 + 20 * M,
      truthful: false,
      gateAfter: 0,
    });
    expect(units).toBe(34);
    // This flight used to stay "departed" for good; now it ends landed, by estimate.
    expect(row?.status).toBe("landed");
    expect(row?.arr_rwy_act).not.toBeNull();
    expect(row?.next_poll_at).toBeNull();
    expect(row?.next_adsb_at).toBeNull();
    // The extra poll came after the second arrival poll (A+30), and before the estimate was written.
    expect(row?.last_polled_at as number).toBeGreaterThan(T0 + 5100 + 30 * M);
    expect(row?.arr_rwy_act as number).toBeLessThanOrEqual(T0 + 12 * H);
  });

  it("C2: ADS-B lost, provider truthful, plane lands 42 min late: the extra poll says arrived", async () => {
    const { row, units } = await lifecycle({
      lands: T0 + 4500 + 42 * M,
      seenUntil: T0 + 900 + 20 * M,
      truthful: true,
      gateAfter: 200,
    });
    expect(units).toBe(34);
    expect(row?.status).toBe("arrived");
    expect(row?.next_poll_at).toBeNull();
  });
});
