import { describe, expect, it } from "vitest";
import { routeArc, securityBands } from "../src/flights/pass/arc.ts";
import { flightTimeRow, timeRows } from "../src/flights/TimesCard.tsx";
import { summaryText } from "../src/flights/UpdatesCard.tsx";
import { regionOf, stampDate, tiltOf } from "../src/ui/stamp.ts";
import { DEP, flight } from "./fixture.ts";

const ctx = { mode: "airport" as const, homeTz: null };

describe("route arc", () => {
  const arc = routeArc(20, 300, 34);
  it("runs code centre to code centre, 4 px above the bottom", () => {
    expect(arc.a).toEqual({ x: 20, y: 30 });
    expect(arc.b).toEqual({ x: 300, y: 30 });
    expect(arc.d).toBe("M20.0 30.0 Q160.0 -18.0 300.0 30.0");
  });
  it("peaks halfway, H − 10 above the baseline, flying level", () => {
    const mid = arc.at(0.5);
    expect(mid.x).toBeCloseTo(160, 0);
    expect(mid.y).toBeCloseTo(6, 0);
    expect(mid.deg).toBeCloseTo(90, 0);
  });
  it("is longer than the chord and climbs at the start", () => {
    expect(arc.length).toBeGreaterThan(280);
    expect(arc.at(0).deg).toBeLessThan(90);
    expect(arc.at(1).y).toBeCloseTo(30, 0);
  });
  it("security pattern: 12 bands across the box", () => {
    const bands = securityBands();
    expect(bands).toHaveLength(12);
    expect(bands[0]?.startsWith("M0.0 ")).toBe(true);
  });
});

describe("stamps", () => {
  it("four regions by country", () => {
    expect(regionOf("NL")).toBe("eu");
    expect(regionOf("cn")).toBe("ap");
    expect(regionOf("AU")).toBe("ap");
    expect(regionOf("US")).toBe("am");
    expect(regionOf("ZA")).toBe("afme");
    expect(regionOf("AE")).toBe("afme");
  });
  it("a fixed tilt per country, ±2 or ±4", () => {
    expect([-4, -2, 2, 4]).toContain(tiltOf("CN"));
    expect(tiltOf("CN")).toBe(tiltOf("cn"));
  });
  it("first-landing date in caps", () => {
    expect(stampDate("2026-11-08")).toBe("08 NOV");
  });
});

describe("Times card rows", () => {
  it("scheduled and latest, warn when 5 min or more late, Actual once known", () => {
    const base = flight();
    const times = base.state.times;
    const f = flight({
      state: {
        ...base.state,
        arrBelt: "7",
        times: {
          ...times,
          gateDep: { ...times.gateDep, estimated: DEP + 1500, actual: DEP + 1500 },
        },
      },
    });
    const [gate, , , arr] = timeRows(f, ctx);
    expect(gate).toMatchObject({
      sched: "11:00",
      latest: "11:25",
      tone: "warn",
      caption: "Actual",
    });
    expect(arr).toMatchObject({ latest: null, tone: null, caption: "Belt 7" });
  });
  it("an estimated landing is captioned 'Estimated', not 'Actual'", () => {
    const base = flight();
    const f = flight({
      landingEstimated: true,
      state: {
        ...base.state,
        status: "landed",
        times: { ...base.state.times, rwyArr: { ...base.state.times.rwyArr, actual: DEP + 3600 } },
      },
    });
    const rows = timeRows(f, ctx);
    expect(rows[2]).toMatchObject({ key: "rwyArr", caption: "Estimated" });
    // The same landing, real: unchanged.
    expect(timeRows({ ...f, landingEstimated: false }, ctx)[2]).toMatchObject({
      caption: "Actual",
    });
  });
  it("cancelled: no latest times", () => {
    const f = flight({ state: { ...flight().state, status: "cancelled" } });
    expect(timeRows(f, ctx).every((r) => r.latest == null)).toBe(true);
  });
});

describe("update summaries", () => {
  it("drop the flight-number prefix and start with a capital", () => {
    expect(summaryText({ label: "KL 555", summary: "KL 555: gate F04 (was E19) AMS" })).toBe(
      "Gate F04 (was E19) AMS",
    );
  });
});

describe("flightTimeRow", () => {
  it("timetable only when there is no news", () => {
    expect(flightTimeRow(flight())).toEqual({ sched: "1 h 15 min", latest: null, caption: null });
  });
  it("adds the expected time once an estimate exists", () => {
    const f = flight();
    const t = f.state.times;
    const late = flight({
      state: {
        ...f.state,
        times: { ...t, gateArr: { ...t.gateArr, estimated: (t.gateArr.scheduled ?? 0) + 600 } },
      },
    });
    expect(flightTimeRow(late)).toEqual({
      sched: "1 h 15 min",
      latest: "1 h 25 min",
      caption: null,
    });
  });
});
