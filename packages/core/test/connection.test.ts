import { describe, expect, it } from "vitest";
import {
  type ConnectionLeg,
  connectionBetween,
  connectionBucket,
  connectionLegOfPublic,
  connectionLegOfView,
  type FlightView,
  type PublicFlight,
} from "../src/index.ts";

const ARR = 1_800_000_000;
const MIN = 60;
const HOUR = 3600;

const first = (over: Partial<ConnectionLeg> = {}): ConnectionLeg => ({
  who: "me",
  originIata: "AMS",
  destIata: "PVG",
  divertedTo: null,
  status: "scheduled",
  arr: ARR,
  dep: ARR - 10 * HOUR,
  ...over,
});
const second = (gap: number, over: Partial<ConnectionLeg> = {}): ConnectionLeg => ({
  who: "me",
  originIata: "PVG",
  destIata: "NRT",
  divertedTo: null,
  status: "scheduled",
  arr: ARR + gap + 3 * HOUR,
  dep: ARR + gap,
  ...over,
});
const bucketOf = (gap: number) => connectionBetween(first(), second(gap))?.bucket;

describe("connectionBetween: buckets (CONFIG.connection)", () => {
  it("risky under 45 min, tight under 75, normal under 8 h, long from 8 h", () => {
    expect(bucketOf(44 * MIN + 59)).toBe("risky");
    expect(bucketOf(45 * MIN)).toBe("tight");
    expect(bucketOf(74 * MIN + 59)).toBe("tight");
    expect(bucketOf(75 * MIN)).toBe("normal");
    expect(bucketOf(7 * HOUR + 59 * MIN + 59)).toBe("normal");
    expect(bucketOf(8 * HOUR)).toBe("long");
    expect(bucketOf(12 * HOUR)).toBe("long");
  });
  it("a zero gap is risky, not missed", () => {
    expect(bucketOf(0)).toBe("risky");
  });
  it("a negative gap at the same airport is missed, with the gap kept negative", () => {
    const c = connectionBetween(first(), second(-20 * MIN));
    expect(c).toEqual({ gapSec: -20 * MIN, at: "PVG", bucket: "missed", airportChange: false });
    expect(connectionBucket(-1)).toBe("missed");
  });
});

describe("connectionBetween: windows", () => {
  it("the same airport pairs up to 12 h", () => {
    expect(connectionBetween(first(), second(11 * HOUR + 59 * MIN))).not.toBeNull();
    expect(connectionBetween(first(), second(12 * HOUR + 1))).toBeNull();
  });
  it("a changed airport pairs up to 24 h, and the pair reads 'PVG to SHA'", () => {
    const sha = { originIata: "SHA" };
    const c = connectionBetween(first(), second(23 * HOUR + 59 * MIN, sha));
    expect(c).toEqual({
      gapSec: 23 * HOUR + 59 * MIN,
      at: "PVG to SHA",
      bucket: "long",
      airportChange: true,
    });
    expect(connectionBetween(first(), second(24 * HOUR + 1, sha))).toBeNull();
  });
  it("a changed airport keeps the short buckets (they win over the flag)", () => {
    const c = connectionBetween(first(), second(60 * MIN, { originIata: "SHA" }));
    expect(c).toMatchObject({ bucket: "tight", airportChange: true });
  });
  it("a negative gap at another airport is not a connection", () => {
    expect(connectionBetween(first(), second(-30 * MIN, { originIata: "SHA" }))).toBeNull();
  });
  it("an hour past the 12 h window at a changed airport still pairs (24 h)", () => {
    expect(connectionBetween(first(), second(13 * HOUR, { originIata: "SHA" }))).not.toBeNull();
  });
});

describe("connectionBetween: who and what", () => {
  it("different people never pair", () => {
    expect(connectionBetween(first(), second(2 * HOUR, { who: "friend-1" }))).toBeNull();
    expect(
      connectionBetween(first({ who: "friend-1" }), second(2 * HOUR, { who: "friend-2" })),
    ).toBeNull();
  });
  it("the same friend pairs", () => {
    const c = connectionBetween(first({ who: "friend-1" }), second(2 * HOUR, { who: "friend-1" }));
    expect(c?.bucket).toBe("normal");
  });
  it("a cancelled leg on either side is no connection", () => {
    expect(connectionBetween(first({ status: "cancelled" }), second(HOUR))).toBeNull();
    expect(connectionBetween(first(), second(HOUR, { status: "cancelled" }))).toBeNull();
  });
  it("missing times give null", () => {
    expect(connectionBetween(first({ arr: null }), second(HOUR))).toBeNull();
    expect(connectionBetween(first(), second(HOUR, { dep: null }))).toBeNull();
  });
  it("a diverted first leg lands at divertedTo", () => {
    const div = first({ status: "diverted", divertedTo: "SHA" });
    expect(connectionBetween(div, second(2 * HOUR))).toMatchObject({
      at: "SHA to PVG",
      airportChange: true,
    });
    expect(connectionBetween(div, second(2 * HOUR, { originIata: "SHA" }))).toMatchObject({
      at: "SHA",
      airportChange: false,
    });
    // Diverted without a known airport: the planned destination stands.
    expect(
      connectionBetween(first({ status: "diverted", divertedTo: null }), second(2 * HOUR)),
    ).toMatchObject({ at: "PVG" });
  });
  it("legs in the other order are a different question: the function takes (first, second)", () => {
    // Swapped, the 'second' (PVG to NRT) lands at NRT, where nothing leaves; it never pairs.
    expect(connectionBetween(second(2 * HOUR), first())).toBeNull();
  });
});

const view = (over: Partial<FlightView["state"]["times"]> = {}): FlightView =>
  ({
    id: "f1",
    origin: { iata: "AMS", tz: "Europe/Amsterdam", lat: null, lon: null },
    dest: { iata: "PVG", tz: "Asia/Shanghai", lat: null, lon: null },
    divertedTo: null,
    state: {
      status: "scheduled",
      times: {
        gateDep: { scheduled: ARR - 10 * HOUR },
        gateArr: { scheduled: ARR },
        rwyDep: {},
        rwyArr: {},
        ...over,
      },
    },
  }) as unknown as FlightView;

describe("adapters", () => {
  it("a view uses the best gate arrival, so a live delay moves the bucket", () => {
    const a = connectionLegOfView(view(), "me");
    expect(a.arr).toBe(ARR);
    const late = connectionLegOfView(
      view({ gateArr: { scheduled: ARR, estimated: ARR + 30 * MIN } }),
      "me",
    );
    expect(late.arr).toBe(ARR + 30 * MIN);
    expect(connectionBetween(late, second(60 * MIN))?.bucket).toBe("risky");
    expect(connectionBetween(a, second(60 * MIN))?.bucket).toBe("tight");
  });
  it("falls back to the runway arrival, and a leg with neither has no arrival", () => {
    const rwy = connectionLegOfView(view({ gateArr: {}, rwyArr: { actual: ARR - 5 * MIN } }), "me");
    expect(rwy.arr).toBe(ARR - 5 * MIN);
    expect(connectionLegOfView(view({ gateArr: {}, rwyArr: {} }), "me").arr).toBeNull();
  });
  it("a public flight gives the same leg", () => {
    const pf: PublicFlight = {
      firstName: "Ada",
      flightNumber: "MU 736",
      status: "scheduled",
      origin: { iata: "AMS", tz: "Europe/Amsterdam" },
      dest: { iata: "PVG", tz: "Asia/Shanghai" },
      times: {
        gateDep: { scheduled: ARR - 10 * HOUR },
        gateArr: { scheduled: ARR, estimated: ARR + 10 * MIN },
        rwyDep: {},
        rwyArr: {},
      },
      divertedTo: "SHA",
    };
    expect(connectionLegOfPublic(pf, "ada")).toEqual({
      who: "ada",
      originIata: "AMS",
      destIata: "PVG",
      divertedTo: "SHA",
      status: "scheduled",
      arr: ARR + 10 * MIN,
      dep: ARR - 10 * HOUR,
    });
  });
});
