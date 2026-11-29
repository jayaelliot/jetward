import type { FlightView, LiveFix } from "@jetward/core";
import { describe, expect, it } from "vitest";
import {
  canFollow,
  emergencyOf,
  inboundTitle,
  liveCardModel,
  liveCardShown,
} from "../src/flights/live-model.ts";
import { DEP, flight } from "./fixture.ts";

const U = { distance: "km", altitude: "ft", speed: "kt" } as const;
const NOW = DEP + 3600;

function airborne(lastFix: Partial<NonNullable<FlightView["adsb"]>["lastFix"]> | null = {}) {
  const f = flight();
  f.state.status = "departed";
  f.state.times.rwyDep.actual = DEP + 600;
  f.adsb = {
    takeoffAt: DEP + 600,
    landedAt: null,
    lastFix:
      lastFix == null
        ? null
        : {
            lat: 52,
            lon: 2,
            at: NOW - 4,
            gsKt: 472,
            trackDeg: 274,
            altFt: 37_024,
            onGround: false,
            rateFpm: 1_840,
            ...lastFix,
          },
  };
  return f;
}

function liveFix(over: Partial<LiveFix> = {}): LiveFix {
  return {
    at: (NOW - 4) * 1000,
    lat: 52,
    lon: 2,
    altFt: 37_024,
    onGround: false,
    gsKt: 472,
    trackDeg: 274,
    rateFpm: 1_840,
    mach: 0.78,
    navAltFt: 37_000,
    squawk: "2312",
    emergency: "none",
    ...over,
  };
}

describe("when the card shows", () => {
  it("only while the plane is in the air, and never for manual flights", () => {
    expect(liveCardShown(airborne(), NOW)).toBe(true);
    expect(liveCardShown(flight(), DEP - 7200)).toBe(false);
    const landed = airborne();
    landed.state.status = "landed";
    landed.state.times.rwyArr.actual = DEP + 3000;
    expect(liveCardShown(landed, NOW)).toBe(false);
    expect(liveCardShown({ ...airborne(), manual: true }, NOW)).toBe(false);
  });

  it("Follow needs a fix at most ten minutes old", () => {
    expect(canFollow(airborne({ at: NOW - 600 }), NOW)).toBe(true);
    expect(canFollow(airborne({ at: NOW - 601 }), NOW)).toBe(false);
    expect(canFollow(airborne(null), NOW)).toBe(false);
    expect(canFollow(flight(), DEP - 7200)).toBe(false);
  });
});

describe("the inbound variant", () => {
  it("titles the card by the inbound flight, or without it", () => {
    const f = flight();
    expect(inboundTitle(f)).toBe("Your plane · in the air");
    f.inbound = { flight: "KL 1002", origin: "LHR", status: "departed", arr: DEP - 3600 };
    expect(inboundTitle(f)).toBe("Your plane · now flying KL 1002");
    f.inbound = { flight: " ", origin: "LHR", status: "departed", arr: null };
    expect(inboundTitle(f)).toBe("Your plane · in the air");
  });

  it("Follow also applies to the inbound aircraft while it is in focus", () => {
    const before = DEP - 3600;
    const f = flight();
    f.adsb = {
      takeoffAt: null,
      landedAt: null,
      lastFix: { lat: 52.5, lon: 2, at: before - 60, gsKt: 400, onGround: false, trackDeg: 90 },
    };
    expect(canFollow(f, before)).toBe(false);
    expect(canFollow(f, before, true)).toBe(true);
    expect(canFollow(f, before + 700, true)).toBe(false); // the fix is too old
  });
});

describe("emergencyOf", () => {
  it("reads the three squawks", () => {
    expect(emergencyOf({ squawk: "7700", emergency: null })?.text).toBe(
      "Squawking 7700: the crew has declared an emergency.",
    );
    expect(emergencyOf({ squawk: "7600", emergency: null })?.text).toBe(
      "Squawking 7600: radio trouble. The crew can still fly the plane normally.",
    );
    expect(emergencyOf({ squawk: "7500", emergency: "none" })?.text).toBe(
      "Squawking 7500: the hijack code. This is often a transponder set by mistake.",
    );
  });
  it("reads the emergency field when the squawk isn't one", () => {
    expect(emergencyOf({ squawk: "2312", emergency: "general" })?.kind).toBe("general");
    expect(emergencyOf({ squawk: null, emergency: "nordo" })?.kind).toBe("nordo");
    expect(emergencyOf({ squawk: null, emergency: "unlawful" })?.kind).toBe("unlawful");
    expect(emergencyOf({ squawk: null, emergency: "lifeguard" })?.kind).toBe("other");
  });
  it("nothing for a normal fix", () => {
    expect(emergencyOf({ squawk: "2312", emergency: "none" })).toBeNull();
    expect(emergencyOf({ squawk: "7000", emergency: null })).toBeNull();
    expect(emergencyOf({ squawk: null, emergency: null })).toBeNull();
    expect(emergencyOf(null)).toBeNull();
  });
});

describe("liveCardModel", () => {
  it("tiles in the Settings units", () => {
    const m = liveCardModel({ f: airborne(), state: "live", fixes: [liveFix()], now: NOW }, U);
    expect(m.tiles?.map((t) => [t.label, t.value])).toEqual([
      ["Altitude", "37,000 ft"],
      ["Ground speed", "472 kt"],
      ["Vertical rate", "↑ 1,800 ft/min"],
      ["Heading", "274° W"],
    ]);
    const metric = liveCardModel(
      { f: airborne(), state: "live", fixes: [liveFix()], now: NOW },
      { distance: "km", altitude: "m", speed: "kmh" },
    );
    expect(metric.tiles?.map((t) => t.value)).toEqual([
      "11,280 m",
      "874 km/h",
      "↑ 9.1 m/s",
      "274° W",
    ]);
  });

  it("a missing value is null (the card draws a dash)", () => {
    const m = liveCardModel(
      { f: airborne({ rateFpm: null, gsKt: null }), state: "none", fixes: [], now: NOW },
      U,
    );
    expect(m.tiles?.map((t) => t.value)).toEqual(["37,000 ft", null, null, "274° W"]);
  });

  it("extras line from the live fix, only the parts present", () => {
    const f = airborne();
    const full = liveCardModel({ f, state: "live", fixes: [liveFix()], now: NOW }, U);
    expect(full.extras).toBe("Mach 0.78 · Selected 37,000 ft · Squawk 2312");
    const some = liveCardModel(
      { f, state: "live", fixes: [liveFix({ mach: null, navAltFt: null })], now: NOW },
      U,
    );
    expect(some.extras).toBe("Squawk 2312");
    const none = liveCardModel(
      {
        f,
        state: "live",
        fixes: [liveFix({ mach: null, navAltFt: null, squawk: null })],
        now: NOW,
      },
      U,
    );
    expect(none.extras).toBeNull();
    // A server fix newer than the live fix leaves the extras out.
    const newer = airborne({ at: NOW - 1 });
    expect(
      liveCardModel({ f: newer, state: "live", fixes: [liveFix()], now: NOW }, U).extras,
    ).toBeNull();
  });

  it("emergency from the live fix on show", () => {
    const m = liveCardModel(
      { f: airborne(), state: "live", fixes: [liveFix({ squawk: "7700" })], now: NOW },
      U,
    );
    expect(m.emergency?.kind).toBe("general");
    expect(m.extras).toContain("Squawk 7700");
  });

  it("footer: live and fresh ticks in seconds", () => {
    const f = airborne();
    const m = liveCardModel({ f, state: "live", fixes: [liveFix()], now: NOW }, U);
    expect(m.footer).toEqual({ text: "Updated 4 s ago", source: true, resume: false });
    expect(m.dim).toBe(false);
    const later = liveCardModel({ f, state: "live", fixes: [liveFix()], now: NOW + 20 }, U);
    expect(later.footer?.text).toBe("Updated 24 s ago");
  });

  it("footer: no signal over a minute dims the values", () => {
    const f = airborne({ at: NOW - 12 * 60 });
    const fix = liveFix({ at: (NOW - 12 * 60) * 1000 });
    const m = liveCardModel({ f, state: "live", fixes: [fix], now: NOW }, U);
    expect(m.footer).toEqual({ text: "Last seen 12 min ago", source: true, resume: false });
    expect(m.dim).toBe(true);
    const edge = liveCardModel(
      {
        f: airborne({ at: NOW - 60 }),
        state: "live",
        fixes: [liveFix({ at: (NOW - 60) * 1000 })],
        now: NOW,
      },
      U,
    );
    expect(edge.dim).toBe(false);
    expect(edge.footer?.text).toBe("Updated 60 s ago");
  });

  it("footer: idle offers Resume", () => {
    const m = liveCardModel({ f: airborne(), state: "idle", fixes: [liveFix()], now: NOW }, U);
    expect(m.footer).toEqual({ text: "Live paused", source: false, resume: true });
    expect(m.dim).toBe(false);
  });

  it("footer: paused for the data limit, or busy, says how old the position is", () => {
    const f = airborne({ at: NOW - 3 * 60 });
    expect(liveCardModel({ f, state: "paused-budget", fixes: [], now: NOW }, U).footer?.text).toBe(
      "Live paused for today (data limit). From our last check, 3 min ago.",
    );
    for (const state of ["paused-rate", "error"] as const) {
      expect(liveCardModel({ f, state, fixes: [], now: NOW }, U).footer).toEqual({
        text: "Live data is busy. From our last check, 3 min ago.",
        source: false,
        resume: false,
      });
    }
  });

  it("footer: a server fix only", () => {
    const f = airborne({ at: NOW - 3 * 60 });
    for (const state of ["off", "none"] as const) {
      expect(liveCardModel({ f, state, fixes: [], now: NOW }, U).footer).toEqual({
        text: "From our last check, 3 min ago",
        source: true,
        resume: false,
      });
    }
  });

  it("no fix at all: one line instead of the grid, no footer", () => {
    const m = liveCardModel({ f: airborne(null), state: "none", fixes: [], now: NOW }, U);
    expect(m.tiles).toBeNull();
    expect(m.empty).toBe("No position yet. The map shows where the timetable puts the plane.");
    expect(m.footer).toBeNull();
    expect(m.extras).toBeNull();
    expect(m.emergency).toBeNull();
    const idle = liveCardModel({ f: airborne(null), state: "idle", fixes: [], now: NOW }, U);
    expect(idle.footer?.resume).toBe(true);
  });
});
