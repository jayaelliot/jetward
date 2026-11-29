import { describe, expect, it } from "vitest";
import {
  type FlightView,
  FRIEND_LIST_HOLD,
  FRIEND_OPEN_HOLD,
  friendFlightEnd,
  publicFlight,
  publicStatus,
  shareLinkEnd,
  type TimeTriple,
} from "../src/index.ts";

const DEP = 1_800_000_000;
const HOUR = 3600;

/** A flight view with every private field filled, so a leak shows up as a value in the output. */
function view(over: Partial<FlightView["state"]> = {}, top: Partial<FlightView> = {}): FlightView {
  return {
    id: "flight-secret-id",
    etag: "3.4",
    label: "KL 1521",
    marketing: "AF 8231",
    carrier: "KL",
    number: "1521",
    depDate: "2027-01-15",
    origin: { iata: "AMS", tz: "Europe/Amsterdam", lat: 52.3, lon: 4.76 },
    dest: { iata: "BCN", tz: "Europe/Madrid", lat: 41.3, lon: 2.08 },
    state: {
      status: "scheduled",
      times: {
        gateDep: { firstSeen: DEP - 600, scheduled: DEP, estimated: DEP + 1500 },
        gateArr: { scheduled: DEP + 2 * HOUR, estimated: DEP + 2 * HOUR + 1500 },
        rwyDep: { scheduled: DEP + 600 },
        rwyArr: { scheduled: DEP + 2 * HOUR - 600 },
      },
      depTerminal: "1",
      depGate: "D7",
      arrTerminal: "2",
      arrGate: "B12",
      arrBelt: "4",
      aircraftType: "Boeing 737-800",
      tail: "PH-BXA",
      ...over,
    },
    divertedTo: null,
    distanceKm: 1240,
    inbound: { flight: "KL 1520", origin: "LHR", status: "landed", arr: DEP - 1000 },
    adsb: { takeoffAt: DEP + 700, landedAt: null, lastFix: null },
    track: { t0: DEP, points: [], source: "adsb" } as unknown as NonNullable<FlightView["track"]>,
    lastCheckedAt: DEP - 100,
    checkNowAt: DEP - 200,
    manual: false,
    role: "traveller",
    booking: {
      seat: "14C",
      cabin: "Business",
      reason: "Work trip",
      notes: "Bring the red folder",
      pnr: "XQ7B2L",
    },
    fieldTimes: { seat: 1 },
    createdAt: 5,
    ...top,
  };
}

const times = (over: Partial<Record<"gateDep" | "gateArr" | "rwyDep" | "rwyArr", TimeTriple>>) => ({
  gateDep: { scheduled: DEP },
  gateArr: { scheduled: DEP + 2 * HOUR },
  rwyDep: { scheduled: DEP + 600 },
  rwyArr: { scheduled: DEP + 2 * HOUR - 600 },
  ...over,
});

describe("publicFlight", () => {
  it("has exactly these keys, so a new field is added on purpose", () => {
    const v = view({}, { divertedTo: "GRO", landingEstimated: true });
    const p = publicFlight(v, "Dee", {
      cityOf: (i) => ({ AMS: "Amsterdam", BCN: "Barcelona" })[i],
    });
    expect(Object.keys(p).sort()).toEqual(
      [
        "aircraftType",
        "airline",
        "arrBelt",
        "arrGate",
        "arrTerminal",
        "depGate",
        "depTerminal",
        "dest",
        "divertedTo",
        "firstName",
        "flightNumber",
        "landingEstimated",
        "origin",
        "status",
        "times",
      ].sort(),
    );
    expect(Object.keys(p.origin).sort()).toEqual(["city", "iata", "tz"]);
    expect(Object.keys(p.times).sort()).toEqual(["gateArr", "gateDep", "rwyArr", "rwyDep"]);
    for (const t of Object.values(p.times)) {
      expect(Object.keys(t).every((k) => ["scheduled", "estimated", "actual"].includes(k))).toBe(
        true,
      );
    }
  });

  it("carries none of the private values of a fully filled view", () => {
    const p = publicFlight(view(), "Dee");
    const json = JSON.stringify(p);
    for (const secret of [
      "XQ7B2L",
      "14C",
      "Business",
      "Work trip",
      "red folder",
      "PH-BXA",
      "flight-secret-id",
      "AF 8231",
      "KL 1520",
      "3.4",
      "adsb",
      "booking",
      "track",
    ]) {
      expect(json).not.toContain(secret);
    }
    expect(p.firstName).toBe("Dee");
    expect(p.airline).toBe("KLM Royal Dutch Airlines");
  });

  it("leaves out what we don't have, with no placeholders", () => {
    const p = publicFlight(
      view({ depGate: null, arrBelt: null, aircraftType: null, depTerminal: null }),
      "Dee",
    );
    expect(p).not.toHaveProperty("depGate");
    expect(p).not.toHaveProperty("arrBelt");
    expect(p).not.toHaveProperty("aircraftType");
    expect(p).not.toHaveProperty("depTerminal");
    expect(p).not.toHaveProperty("divertedTo");
    expect(p.origin).not.toHaveProperty("city");
    expect(JSON.stringify(p)).not.toMatch(/null|"—"|undefined/);
  });

  it("folds the first-seen time into scheduled", () => {
    const p = publicFlight(view({ times: times({ gateDep: { firstSeen: DEP - 60 } }) }), "Dee");
    expect(p.times.gateDep).toEqual({ scheduled: DEP - 60 });
  });
});

describe("publicStatus", () => {
  const pf = (state: Partial<FlightView["state"]>, top: Partial<FlightView> = {}) =>
    publicFlight(view(state, top), "Dee");

  it("before take-off: on time once the provider has spoken, a countdown within 24 h", () => {
    const p = pf({ times: times({ gateDep: { scheduled: DEP, estimated: DEP } }) });
    const s = publicStatus(p, DEP - 5 * HOUR);
    expect(s.word).toBe("On time");
    expect(s.tone).toBe("ok");
    expect(s.countdown).toEqual({ to: "departure", seconds: 5 * HOUR });
    expect(s.progress).toBeNull();
    expect(s.final).toBe(false);
  });

  it("says nothing about being on time when only the timetable is known", () => {
    const s = publicStatus(pf({ times: times({}) }), DEP - 5 * HOUR);
    expect(s.word).toBe("No status yet");
    expect(s.tone).toBe("neutral");
  });

  it("more than 24 h out has no countdown", () => {
    const s = publicStatus(pf({ times: times({}) }), DEP - 30 * HOUR);
    expect(s.countdown).toBeNull();
  });

  it("a late departure says Delayed with a delay pill", () => {
    const s = publicStatus(pf({}), DEP - 2 * HOUR);
    expect(s.word).toBe("Delayed");
    expect(s.delayText).toBe("25 min late");
    expect(s.tone).toBe("warn");
  });

  it("in the air: progress from the shared progress function, countdown to landing", () => {
    const p = pf({
      status: "departed",
      times: times({ rwyDep: { scheduled: DEP + 600, actual: DEP + 700 } }),
    });
    const s = publicStatus(p, DEP + HOUR);
    expect(s.word).toBe("In the air");
    expect(s.progress).toBeGreaterThan(0);
    expect(s.progress).toBeLessThan(1);
    expect(s.countdown?.to).toBe("landing");
    expect(s.final).toBe(false);
  });

  it("landed: full progress, a landing time, final only an hour after the gate", () => {
    const state = {
      status: "arrived" as const,
      times: times({
        rwyDep: { scheduled: DEP + 600, actual: DEP + 700 },
        rwyArr: { actual: DEP + 2 * HOUR },
        gateArr: { scheduled: DEP + 2 * HOUR, actual: DEP + 2 * HOUR + 300 },
      }),
    };
    const soon = publicStatus(pf(state), DEP + 2 * HOUR + 600);
    expect(soon.word).toBe("Landed");
    expect(soon.progress).toBe(1);
    expect(soon.landedAt).toBe(DEP + 2 * HOUR);
    expect(soon.countdown).toBeNull();
    expect(soon.final).toBe(false);
    expect(publicStatus(pf(state), DEP + 4 * HOUR).final).toBe(true);
  });

  it("cancelled: bad pill, no countdown, no progress, final", () => {
    const s = publicStatus(pf({ status: "cancelled" }), DEP - 2 * HOUR);
    expect(s.word).toBe("Cancelled");
    expect(s.tone).toBe("bad");
    expect(s.countdown).toBeNull();
    expect(s.progress).toBeNull();
    expect(s.delayText).toBeNull();
    expect(s.final).toBe(true);
  });

  it("diverted: names the airport when known", () => {
    const s = publicStatus(pf({ status: "diverted" }, { divertedTo: "GRO" }), DEP + HOUR);
    expect(s.word).toBe("Diverted to GRO");
    expect(s.tone).toBe("bad");
    expect(s.final).toBe(true);
    expect(publicStatus(pf({ status: "diverted" }), DEP + HOUR).word).toBe("Diverted");
  });
});

describe("shareLinkEnd", () => {
  const landed = publicFlight(
    view({
      status: "arrived",
      times: times({
        rwyDep: { actual: DEP + 700 },
        rwyArr: { actual: DEP + 2 * HOUR },
        gateArr: { actual: DEP + 2 * HOUR + 300 },
      }),
    }),
    "Dee",
  );

  it("is 24 h after landing", () => {
    expect(shareLinkEnd(landed, DEP + 3 * HOUR, DEP)).toBe(DEP + 2 * HOUR + 24 * HOUR);
  });

  it("is open-ended before landing", () => {
    expect(shareLinkEnd(publicFlight(view(), "Dee"), DEP - HOUR, DEP)).toBeNull();
  });

  it("follows the last status change when cancelled or diverted", () => {
    const c = publicFlight(view({ status: "cancelled" }), "Dee");
    expect(shareLinkEnd(c, DEP, DEP - 5 * HOUR)).toBe(DEP - 5 * HOUR + 24 * HOUR);
  });
});

describe("friendFlightEnd", () => {
  const landed = publicFlight(
    view({
      status: "arrived",
      times: times({ rwyDep: { actual: DEP + 700 }, rwyArr: { actual: DEP + 2 * HOUR } }),
    }),
    "Ada",
  );

  it("is 6 h after landing for the list and 7 days for opening by id", () => {
    expect(friendFlightEnd(landed, DEP + 3 * HOUR, DEP)).toBe(DEP + 8 * HOUR);
    expect(friendFlightEnd(landed, DEP + 3 * HOUR, DEP, FRIEND_OPEN_HOLD)).toBe(
      DEP + 2 * HOUR + 7 * 24 * HOUR,
    );
  });

  it("is open-ended before landing and counts cancelled flights from the last change", () => {
    expect(friendFlightEnd(publicFlight(view(), "Ada"), DEP - HOUR, DEP)).toBeNull();
    const c = publicFlight(view({ status: "cancelled" }), "Ada");
    expect(friendFlightEnd(c, DEP, DEP - 5 * HOUR)).toBe(DEP + HOUR);
    expect(FRIEND_LIST_HOLD).toBe(6 * HOUR);
  });
});
