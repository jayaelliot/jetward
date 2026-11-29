import { describe, expect, it } from "vitest";
import { isPast } from "../src/lib/describe.ts";
import { clock, dayShift, delayBadge } from "../src/lib/format.ts";
import { ARR, DEP, flight } from "./fixture.ts";

describe("isPast", () => {
  it("keeps a future cancelled flight upcoming", () => {
    const c = flight();
    c.state.status = "cancelled";
    expect(isPast(c, DEP - 86400)).toBe(false);
    expect(isPast(c, DEP + 6 * 3600)).toBe(true);
  });
  it("moves arrived flights to the past", () => {
    const f = flight();
    f.state.times.gateArr.actual = ARR;
    expect(isPast(f, ARR + 60)).toBe(true);
  });
});

describe("delayBadge", () => {
  it("is on time within 5 minutes, late or early beyond", () => {
    const f = flight();
    f.state.times.gateDep.estimated = DEP + 120;
    expect(delayBadge(f)).toEqual({ text: "On time", tone: "good" });
    f.state.times.gateDep.estimated = DEP + 25 * 60;
    expect(delayBadge(f)).toEqual({ text: "25 min late", tone: "warn" });
    f.state.times.gateDep.estimated = DEP - 10 * 60;
    expect(delayBadge(f)).toEqual({ text: "10 min early", tone: "good" });
  });
  it("has no badge for manual flights", () => {
    expect(delayBadge(flight({ manual: true }))).toBeNull();
  });
});

describe("clock", () => {
  const ctxFor = (mode: "airport" | "mine" | "both", homeTz: string | null) => ({ mode, homeTz });
  it("shows airport time by default", () => {
    expect(clock(DEP, "Europe/Amsterdam", ctxFor("airport", "America/New_York"))).toEqual({
      main: "11:00",
      alt: null,
    });
  });
  it("shows the user's zone in mine mode and both in both mode", () => {
    expect(clock(DEP, "Europe/Amsterdam", ctxFor("mine", "Europe/London")).main).toBe("10:00");
    expect(clock(DEP, "Europe/Amsterdam", ctxFor("both", "Europe/London"))).toEqual({
      main: "11:00",
      alt: "10:00 yours",
    });
    expect(clock(DEP, "Europe/Amsterdam", ctxFor("both", "Europe/Berlin")).alt).toBeNull();
  });
  it("counts a day change across zones", () => {
    const dep = Date.parse("2026-11-10T22:30:00Z") / 1000;
    expect(dayShift(dep, "Europe/Amsterdam", dep + 5400, "Europe/London")).toBe(1);
  });
});
