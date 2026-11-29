import type { Phase } from "@jetward/core";
import { describe, expect, it } from "vitest";
import { checkNowState } from "../src/flights/check-now.ts";
import {
  aircraftLine,
  arcProgress,
  blockTime,
  durationParts,
  gateWasFrom,
  passFields,
  passHead,
  passLabel,
  passStep,
  passTimes,
  phaseTrack,
  STEP_LABELS,
  stepOfPhase,
  stubCount,
  stubPill,
} from "../src/flights/pass/pass-model.ts";
import { ARR, DEP, flight } from "./fixture.ts";

const ctx = { mode: "airport" as const, homeTz: null };
const MIN = 60;
const H = 3600;

describe("phase → pass step", () => {
  const cases: [Phase, number | null][] = [
    ["future", 0],
    ["soon", 0],
    ["departure_due", 0],
    ["unknown", 0],
    ["left_gate", 1],
    ["takeoff_due", 1],
    ["took_off_just_now", 2],
    ["took_off_minutes_ago", 2],
    ["in_air", 2],
    ["landing", 2],
    ["landing_due", 2],
    ["landed", 3],
    ["gate_arrival_due", 3],
    ["arrived", 4],
    ["cancelled", null],
    ["diverted", null],
  ];
  for (const [phase, step] of cases) {
    it(`${phase} → ${step}`, () => expect(stepOfPhase(phase)).toBe(step));
  }
  it("has five steps, without boarding", () => {
    expect(STEP_LABELS).toEqual(["Scheduled", "Left gate", "Took off", "Landed", "At gate"]);
  });
  it("cancelled has no step; a diversion follows its times", () => {
    expect(passStep(flight({ state: { ...flight().state, status: "cancelled" } }), DEP)).toBeNull();
    const times = flight().state.times;
    const div = flight({
      state: {
        ...flight().state,
        status: "diverted",
        times: {
          ...times,
          gateDep: { ...times.gateDep, actual: DEP },
          rwyDep: { actual: DEP + 600 },
        },
      },
    });
    expect(passStep(div, DEP + 1200)).toBe(2);
  });
});

describe("phase track", () => {
  it("fills step / 4 × 80 %, rings the current dot", () => {
    const t = phaseTrack(2);
    expect(t.fill).toBe(40);
    expect(t.current).toBe(2);
    expect(t.steps.map((s) => s.state)).toEqual(["done", "done", "current", "later", "later"]);
  });
  it("starts empty and ends all done at the gate", () => {
    expect(phaseTrack(0).fill).toBe(0);
    expect(phaseTrack(0).steps[0]?.state).toBe("current");
    const end = phaseTrack(4);
    expect(end.fill).toBe(80);
    expect(end.steps.every((s) => s.state === "done")).toBe(true);
    expect(end.current).toBe(4);
  });
});

describe("stub countdown", () => {
  it("counts down to departure in hours and minutes", () => {
    const c = stubCount(flight(), DEP - (7 * H + 55 * MIN), ctx);
    expect(c.lead).toBe("Departs in");
    expect(c.value).toEqual({
      kind: "parts",
      parts: [
        { n: "7", u: "h" },
        { n: "55", u: "m" },
      ],
    });
    expect(c.tone).toBe("accent");
  });
  it("turns warn once departure is overdue", () => {
    const c = stubCount(flight(), DEP + 12 * MIN, ctx);
    expect(c.lead).toBe("Due to leave");
    expect(c.tone).toBe("warn");
    expect(c.value).toEqual({ kind: "parts", parts: [{ n: "12", u: "m ago" }] });
  });
  it("in the air: time left to landing", () => {
    const times = flight().state.times;
    const f = flight({
      state: {
        ...flight().state,
        times: {
          ...times,
          gateDep: { ...times.gateDep, actual: DEP },
          rwyDep: { scheduled: DEP + 600, actual: DEP + 600 },
        },
      },
    });
    const c = stubCount(f, DEP + 1200, ctx);
    expect(c.lead).toBe("Lands in");
    expect(c.value.kind).toBe("parts");
  });
  it("landed: the landing time; at the gate: the arrival time", () => {
    const times = flight().state.times;
    const landed = flight({
      state: {
        ...flight().state,
        times: {
          ...times,
          gateDep: { ...times.gateDep, actual: DEP },
          rwyDep: { actual: DEP + 600 },
          rwyArr: { actual: ARR - 600 },
        },
      },
    });
    const c = stubCount(landed, ARR - 500, ctx);
    expect(c.lead).toBe("Landed at");
    expect(c.value).toEqual({ kind: "time", text: "11:05" });
    // Our own estimate says so.
    const guess = stubCount({ ...landed, landingEstimated: true }, ARR - 500, ctx);
    expect(guess.lead).toBe("Landed about");
    expect(guess.value).toEqual({ kind: "time", text: "11:05" });
    expect(passTimes({ ...landed, landingEstimated: true }, ARR - 500, ctx).arr.label).toBe(
      "Landed, estimated",
    );
    expect(passTimes(landed, ARR - 500, ctx).arr.label).toBe("Landed");
    const at = flight({
      state: {
        ...landed.state,
        times: { ...landed.state.times, gateArr: { scheduled: ARR, actual: ARR - 60 } },
      },
    });
    expect(stubCount(at, ARR, ctx).lead).toBe("At the gate");
  });
  it("cancelled reads Cancelled in bad", () => {
    const c = stubCount(
      flight({ state: { ...flight().state, status: "cancelled" } }),
      DEP - H,
      ctx,
    );
    expect(c.value).toEqual({ kind: "word", text: "Cancelled" });
    expect(c.tone).toBe("bad");
  });
  it("no times: waiting", () => {
    const f = flight({
      state: { ...flight().state, times: { gateDep: {}, gateArr: {}, rwyDep: {}, rwyArr: {} } },
    });
    expect(stubCount(f, DEP, ctx)).toEqual({
      lead: "Waiting for times",
      value: { kind: "word", text: "–" },
      tone: "ink",
    });
  });
  it("duration parts: minutes, hours, days", () => {
    expect(durationParts(42 * MIN)).toEqual([{ n: "42", u: "m" }]);
    expect(durationParts(3 * H + 5 * MIN)).toEqual([
      { n: "3", u: "h" },
      { n: "05", u: "m" },
    ]);
    expect(durationParts(53 * H)).toEqual([
      { n: "2", u: "d" },
      { n: "5", u: "h" },
    ]);
    expect(durationParts(20)).toEqual([{ n: "<1", u: "m" }]);
  });
});

describe("stub pill", () => {
  it("late beats everything but cancelled and diverted", () => {
    const times = flight().state.times;
    const late = flight({
      state: {
        ...flight().state,
        times: { ...times, gateDep: { ...times.gateDep, estimated: DEP + 25 * MIN } },
      },
    });
    expect(stubPill(late, DEP - H, false)).toEqual({
      tone: "warn",
      text: "25 min late",
      live: false,
    });
  });
  it("gate changed before take-off, when not late", () => {
    const times = flight().state.times;
    const onTime = flight({
      state: {
        ...flight().state,
        times: { ...times, gateDep: { ...times.gateDep, estimated: DEP } },
      },
    });
    expect(stubPill(onTime, DEP - H, true).text).toBe("Gate changed");
    expect(stubPill(onTime, DEP - H, false)).toEqual({ tone: "ok", text: "On time", live: false });
  });
  it("manual flights are timetable only", () => {
    expect(stubPill(flight({ manual: true }), DEP - H, false).text).toBe("Timetable only");
  });
  it("no estimate yet: no status", () => {
    expect(stubPill(flight(), DEP - H, false)).toEqual({
      tone: "neutral",
      text: "No status yet",
      live: false,
    });
  });
  it("cancelled and diverted are bad", () => {
    expect(
      stubPill(flight({ state: { ...flight().state, status: "cancelled" } }), DEP, false).tone,
    ).toBe("bad");
    expect(
      stubPill(
        flight({ divertedTo: "BRU", state: { ...flight().state, status: "diverted" } }),
        DEP,
        false,
      ).text,
    ).toBe("Diverted to BRU");
  });
});

describe("pass times", () => {
  it("before departure: city-time labels", () => {
    const { dep, arr } = passTimes(flight(), DEP - H, ctx);
    expect(dep).toMatchObject({ time: "11:00", label: "Departs, Amsterdam time", late: false });
    expect(arr).toMatchObject({ time: "11:15", label: "Arrives, London time" });
  });
  it("late: the old time is kept to strike through", () => {
    const times = flight().state.times;
    const f = flight({
      state: {
        ...flight().state,
        times: { ...times, gateDep: { ...times.gateDep, estimated: DEP + 45 * MIN } },
      },
    });
    const { dep } = passTimes(f, DEP - H, ctx);
    expect(dep).toMatchObject({ time: "11:45", was: "11:00", late: true });
  });
  it("time mode both adds your time", () => {
    const { dep } = passTimes(flight(), DEP - H, { mode: "both", homeTz: "America/New_York" });
    expect(dep.label).toBe("Departs, Amsterdam time · 05:00 your time");
  });
  it("at the gate: the belt joins the label", () => {
    const times = flight().state.times;
    const f = flight({
      state: {
        ...flight().state,
        arrBelt: "7",
        times: {
          ...times,
          gateDep: { ...times.gateDep, actual: DEP },
          rwyDep: { actual: DEP + 600 },
          rwyArr: { actual: ARR - 600 },
          gateArr: { scheduled: ARR, actual: ARR },
        },
      },
    });
    const { dep, arr } = passTimes(f, ARR + 60, ctx);
    expect(dep.label).toBe("Left the gate");
    expect(arr.label).toBe("At gate · belt 7");
  });
});

describe("pass fields", () => {
  it("before take-off: terminal and gate; seat only when set", () => {
    const f = flight({ state: { ...flight().state, depTerminal: "2", depGate: "E19" } });
    expect(passFields(f, DEP - H, null).fields.map((x) => x.label)).toEqual(["Terminal", "Gate"]);
    const seated = flight({ ...f, booking: { ...f.booking, seat: "31K" } });
    expect(passFields(seated, DEP - H, null).fields.map((x) => x.label)).toEqual([
      "Terminal",
      "Gate",
      "Seat",
    ]);
  });
  it("followers never see a seat", () => {
    const f = flight({
      role: "follower",
      booking: { ...flight().booking, seat: "31K" },
      state: { ...flight().state, depGate: "E19" },
    });
    expect(passFields(f, DEP - H, null).fields.some((x) => x.key === "seat")).toBe(false);
  });
  it("nothing known: one line", () => {
    expect(passFields(flight(), DEP - H, null)).toEqual({
      fields: [],
      none: "Terminal and gate not published yet.",
    });
  });
  it("a missing value is read out", () => {
    const f = flight({ state: { ...flight().state, depTerminal: "2" } });
    const gate = passFields(f, DEP - H, null).fields.find((x) => x.key === "gate");
    expect(gate).toMatchObject({ value: null, missing: "Gate not published yet" });
  });
  it("after take-off: arrival terminal, gate and belt", () => {
    const times = flight().state.times;
    const f = flight({
      state: {
        ...flight().state,
        arrGate: "D7",
        times: {
          ...times,
          gateDep: { ...times.gateDep, actual: DEP },
          rwyDep: { actual: DEP + 600 },
        },
      },
    });
    expect(passFields(f, DEP + 1200, null).fields.map((x) => x.label)).toEqual([
      "Arr. terminal",
      "Arr. gate",
      "Belt",
    ]);
  });
  it("a gate change keeps the old gate", () => {
    const f = flight({ state: { ...flight().state, depGate: "F04" } });
    expect(passFields(f, DEP - H, "E19").fields.find((x) => x.key === "gate")?.was).toBe("E19");
  });
  it("finds the replaced gate in the updates", () => {
    const entries = [
      { kind: "delay", summary: "KL 1001: now leaves 11:45" },
      { kind: "gate", summary: "KL 1001: terminal 2, gate F04 (was E19) AMS" },
    ];
    expect(gateWasFrom("F04", entries)).toBe("E19");
    expect(gateWasFrom("G01", entries)).toBeNull();
    expect(gateWasFrom(null, entries)).toBeNull();
    expect(gateWasFrom("F04", [{ kind: "gate", summary: "gate F04 AMS" }])).toBeNull();
  });
});

describe("head, aircraft line and label", () => {
  it("head: flight, carrier and type, date, captions", () => {
    const f = flight({
      role: "follower",
      state: { ...flight().state, aircraftType: "Embraer 190" },
    });
    expect(passHead(f)).toEqual({
      flight: "KL 1001",
      sub: "KLM Royal Dutch Airlines · Embraer 190",
      date: "Tue 10 Nov",
      caption: "Following",
    });
  });
  it("aircraft line: type, tail, distance and block time", () => {
    const f = flight({ state: { ...flight().state, aircraftType: "Embraer 190", tail: "PH-EZA" } });
    expect(aircraftLine(f)).toEqual({
      type: "Embraer 190",
      tail: "PH-EZA",
      trip: "370 km · 1 h 15 min",
    });
    expect(blockTime(flight())).toBe("1 h 15 min");
  });
  it("accessible name", () => {
    expect(passLabel(flight())).toBe("Boarding pass, KL 1001 Amsterdam to London");
  });
  it("arc progress: 0 before take-off, 1 once down", () => {
    expect(arcProgress(flight(), DEP - H)).toBe(0);
    const times = flight().state.times;
    const down = flight({
      state: {
        ...flight().state,
        times: { ...times, rwyDep: { actual: DEP + 600 }, rwyArr: { actual: ARR - 600 } },
      },
    });
    expect(arcProgress(down, ARR)).toBe(1);
  });
});

describe("check now", () => {
  it("opens 6 h before departure", () => {
    expect(checkNowState(flight(), DEP - 7 * H, true, null)).toEqual({ kind: "too_early" });
    expect(checkNowState(flight(), DEP - 5 * H, true, null)).toEqual({ kind: "ready" });
  });
  it("waits 15 min after the last check", () => {
    const f = flight({ lastCheckedAt: DEP - 2 * H });
    expect(checkNowState(f, DEP - 2 * H + 60, true, null)).toEqual({
      kind: "too_soon",
      until: DEP - 2 * H + 900,
    });
  });
  it("needs a connection; hidden for manual flights and once over", () => {
    expect(checkNowState(flight(), DEP - H, false, null)).toEqual({ kind: "offline" });
    expect(checkNowState(flight({ manual: true }), DEP - H, true, null)).toEqual({
      kind: "hidden",
    });
    expect(checkNowState(flight(), ARR + 2 * H, true, null)).toEqual({ kind: "hidden" });
  });
});
