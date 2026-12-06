import { describe, expect, it } from "vitest";
import { flightHref, rowModel, spokenDuration } from "../src/flights/row-model.ts";
import { ARR, DEP, flight } from "./fixture.ts";

const ctx = { mode: "airport", homeTz: null } as const;
const H = 3600;

describe("flightHref", () => {
  it("encodes ids for flight-page paths", () => {
    const id = "air/one?x=1&y=2";
    expect(flightHref(id)).toBe(`/f/${encodeURIComponent(id)}`);
  });
});

describe("rowModel rail", () => {
  it("counts calendar days at the origin a day or more out", () => {
    const m = rowModel(flight(), DEP - 8 * 24 * H, ctx);
    expect(m.rail).toEqual({ kind: "count", value: "8", unit: "days", muted: false });
    expect(m.meta).toEqual({ kind: "date", text: "Tue 10 Nov" });
  });
  it("whole hours inside 24 h, then minutes in the last hour", () => {
    expect(rowModel(flight(), DEP - 7 * H - 50 * 60, ctx).rail).toMatchObject({
      value: "7",
      unit: "hours",
    });
    expect(rowModel(flight(), DEP - H - 1, ctx).rail).toMatchObject({ value: "1", unit: "hour" });
    expect(rowModel(flight(), DEP - 42 * 60 - 30, ctx).rail).toMatchObject({
      value: "42",
      unit: "min",
    });
  });
  it("due, then a warn pill once overdue", () => {
    const m = rowModel(flight(), DEP + 12 * 60, ctx);
    expect(m.rail).toEqual({ kind: "dot", dot: "warn", unit: "due" });
    expect(m.meta).toEqual({ kind: "pill", tone: "warn", text: "Was due 12 min ago" });
  });
  it("taxi after the gate, in air with progress once off the ground", () => {
    const f = flight();
    f.state.times.gateDep.actual = DEP + 60;
    expect(rowModel(f, DEP + 300, ctx).rail).toEqual({ kind: "dot", dot: "live", unit: "taxi" });
    f.state.times.rwyDep.actual = DEP + 600;
    const air = rowModel(f, DEP + 1800, ctx);
    expect(air.rail).toEqual({ kind: "dot", dot: "pulse", unit: "in air" });
    expect(air.progress).toBeGreaterThan(0);
    expect(air.progress).toBeLessThan(1);
  });
  it("landed shows the check until the flight is past", () => {
    const f = flight();
    f.state.times.gateDep.actual = DEP;
    f.state.times.rwyDep.actual = DEP + 600;
    f.state.times.rwyArr.actual = ARR - 300;
    f.state.status = "landed";
    const m = rowModel(f, ARR - 120, ctx);
    expect(m.past).toBe(true); // landed counts as finished (lib/describe isPast)
    expect(m.rail).toEqual({ kind: "date", value: "10", unit: "Nov" });
  });
  it("past flights show their date on the rail", () => {
    const f = flight();
    f.state.status = "arrived";
    f.state.times.gateArr.actual = ARR;
    expect(rowModel(f, ARR + 5 * 24 * H, ctx).rail).toEqual({
      kind: "date",
      value: "10",
      unit: "Nov",
    });
  });
  it("past flights from another year show the year under the month", () => {
    const f = flight();
    f.state.status = "arrived";
    f.state.times.gateArr.actual = ARR;
    const m = rowModel(f, ARR + 400 * 24 * H, ctx);
    expect(m.rail).toEqual({ kind: "date", value: "10", unit: "Nov", year: "2026" });
    expect(m.ariaLabel).toContain("2026");
  });
  it("no times: a dash over TBC", () => {
    const f = flight();
    f.state.times.gateDep = {};
    f.state.times.rwyDep = {};
    const m = rowModel(f, DEP - H, ctx);
    expect(m.rail).toEqual({ kind: "unknown" });
    expect(m.dep.time).toBeNull();
  });
});

describe("rowModel next-flight pill", () => {
  it("shows 'Leaves in …' in the meta line for the next flight", () => {
    const m = rowModel(flight(), DEP - 9 * H, ctx, "leaves in 9 hours");
    expect(m.meta).toEqual({ kind: "pill", tone: "neutral", text: "Leaves in 9 hours" });
  });
  it("keeps the date when it isn't the next flight", () => {
    expect(rowModel(flight(), DEP - 9 * H, ctx, null).meta.kind).toBe("date");
  });
  it("lets a 'was due' pill win", () => {
    const m = rowModel(flight(), DEP + 12 * 60, ctx, "leaves in 9 hours");
    expect(m.meta).toMatchObject({ tone: "warn" });
  });
});

describe("rowModel meta and times", () => {
  it("late: a warn pill, the old time struck through and the new one flagged", () => {
    const f = flight();
    f.state.times.gateDep.estimated = DEP + 25 * 60;
    const m = rowModel(f, DEP - 3 * H, ctx);
    expect(m.meta).toEqual({ kind: "pill", tone: "warn", text: "25 min late" });
    expect(m.dep).toMatchObject({ code: "AMS", time: "11:25", was: "11:00", late: true });
    expect(m.ariaLabel).toContain("25 minutes late");
  });
  it("4 minutes late is still on time", () => {
    const f = flight();
    f.state.times.gateDep.estimated = DEP + 4 * 60;
    const m = rowModel(f, DEP - 3 * H, ctx);
    expect(m.meta.kind).toBe("date");
    expect(m.dep.late).toBe(false);
  });
  it("cancelled: a bad pill, a muted rail and scheduled times in grey", () => {
    const f = flight();
    f.state.status = "cancelled";
    f.state.times.gateDep.estimated = DEP + 3600;
    const m = rowModel(f, DEP - 2 * 24 * H, ctx);
    expect(m.meta).toEqual({ kind: "pill", tone: "bad", text: "Cancelled" });
    expect(m.rail).toMatchObject({ kind: "count", muted: true });
    expect(m.dep).toMatchObject({ time: "11:00", muted: true, late: false });
  });
  it("diverted: the pill names the airport and the arrival code changes", () => {
    const f = flight({ divertedTo: "BRU" });
    f.state.status = "diverted";
    f.state.times.gateDep.actual = DEP;
    f.state.times.rwyDep.actual = DEP + 600;
    const m = rowModel(f, DEP + 1800, ctx);
    expect(m.meta).toEqual({ kind: "pill", tone: "bad", text: "Diverted to BRU" });
    expect(m.arr.code).toBe("BRU");
    expect(m.rail).toMatchObject({ kind: "dot", dot: "pulse" });
  });
  it("tags following and manual flights, and names cities", () => {
    const m = rowModel(flight({ role: "follower" }), DEP - 3 * H, ctx);
    expect(m.tag).toBe("Following");
    expect(m.from).toBe("Amsterdam");
    expect(m.to).toBe("London");
    expect(rowModel(flight({ manual: true }), DEP - 3 * H, ctx).tag).toBe("Manual");
  });
  it("last checked only within 24 h of departure", () => {
    const f = flight({ lastCheckedAt: DEP - 4 * H });
    expect(rowModel(f, DEP - 3 * H, ctx).checked).toMatch(/^Last checked \d\d:\d\d$/);
    expect(rowModel(f, DEP - 3 * 24 * H, ctx).checked).toBeNull();
  });
  it("next-day arrivals get +1", () => {
    const f = flight();
    f.state.times.gateArr = { scheduled: DEP + 15 * H };
    expect(rowModel(f, DEP - 3 * H, ctx).arr.plus).toBe(1);
  });
  it("one sentence names the row for VoiceOver", () => {
    expect(rowModel(flight(), DEP - 8 * 24 * H, ctx).ariaLabel).toBe(
      "KL 1001, Amsterdam to London, Tuesday 10 November, departs 11:00, arrives 11:15, flight time 1 hour 15 minutes, in 8 days",
    );
  });
});

describe("spokenDuration", () => {
  it("spells out hours and minutes", () => {
    expect(spokenDuration(25 * 60)).toBe("25 minutes");
    expect(spokenDuration(65 * 60)).toBe("1 hour 5 minutes");
    expect(spokenDuration(2 * H)).toBe("2 hours");
    expect(spokenDuration(3 * 24 * H)).toBe("3 days");
  });
});

describe("rowModel flight time", () => {
  it("shows the expected gate-to-gate time and speaks it", () => {
    const m = rowModel(flight(), DEP - 8 * 24 * H, ctx);
    expect(m.duration).toBe("1 h 15 min");
    expect(m.ariaLabel).toContain("flight time 1 hour 15 minutes");
  });
  it("follows a late arrival estimate", () => {
    const f = flight();
    const t = f.state.times;
    const late = flight({
      state: { ...f.state, times: { ...t, gateArr: { ...t.gateArr, estimated: ARR + 600 } } },
    });
    expect(rowModel(late, DEP - H, ctx).duration).toBe("1 h 25 min");
  });
  it("has none for a cancelled flight", () => {
    const f = flight();
    const m = rowModel(flight({ state: { ...f.state, status: "cancelled" } }), DEP - H, ctx);
    expect(m.duration).toBeNull();
  });
});
