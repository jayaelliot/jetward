import { zonedToUtc } from "@jetward/core";
import { describe, expect, it } from "vitest";
import { buildManual, type ManualInput } from "../src/lib/manual.ts";

const AMS = { iata: "AMS", tz: "Europe/Amsterdam", lat: 52.3086, lon: 4.7639 };
const JFK = { iata: "JFK", tz: "America/New_York", lat: 40.6413, lon: -73.7781 };
const PVG = { iata: "PVG", tz: "Asia/Shanghai", lat: 31.1434, lon: 121.8052 };

const base: ManualInput = {
  carrier: "kl",
  number: "0641",
  date: "2026-11-10",
  origin: AMS,
  dest: JFK,
  depTime: "10:30",
  arrTime: "12:45",
  aircraftType: "",
  tail: "",
};
const NOW = Date.parse("2026-11-01T00:00:00Z") / 1000;

describe("buildManual", () => {
  it("converts local times at each airport", () => {
    const r = buildManual(base, NOW);
    if (!r.ok) throw new Error(r.error);
    expect(r.body.dep).toBe(zonedToUtc("2026-11-10", "10:30", "Europe/Amsterdam"));
    expect(r.body.arr).toBe(zonedToUtc("2026-11-10", "12:45", "America/New_York"));
    expect(r.body.carrier).toBe("KL");
    expect(r.body.number).toBe("641");
    expect(r.preview.state.status).toBe("scheduled");
    expect(r.preview.manual).toBe(true);
    expect(r.preview.distanceKm).toBeGreaterThan(5000);
  });
  it("rolls the arrival to the next day for a night flight", () => {
    const r = buildManual({ ...base, dest: PVG, depTime: "13:00", arrTime: "07:00" }, NOW);
    if (!r.ok) throw new Error(r.error);
    expect(r.arrivesDayOffset).toBe(1);
    expect(r.body.arr as number).toBeGreaterThan(r.body.dep as number);
  });
  it("lands on the previous local date eastbound across the date line", () => {
    const AKL = { iata: "AKL", tz: "Pacific/Auckland", lat: -37.0082, lon: 174.785 };
    const HNL = { iata: "HNL", tz: "Pacific/Honolulu", lat: 21.3245, lon: -157.925 };
    const r = buildManual(
      { ...base, origin: AKL, dest: HNL, date: "2026-11-10", depTime: "10:00", arrTime: "20:00" },
      NOW,
    );
    if (!r.ok) throw new Error(r.error);
    expect(r.body.arr).toBe(zonedToUtc("2026-11-09", "20:00", "Pacific/Honolulu"));
    expect((r.body.arr as number) - (r.body.dep as number)).toBe(9 * 3600);
    expect(r.arrivesDayOffset).toBe(-1);
  });
  it("marks past flights as arrived", () => {
    const r = buildManual({ ...base, date: "2025-01-05" }, NOW);
    if (!r.ok) throw new Error(r.error);
    expect(r.preview.state.status).toBe("arrived");
  });
  it("allows no airline at all", () => {
    const r = buildManual({ ...base, carrier: "", number: "" }, NOW);
    if (!r.ok) throw new Error(r.error);
    expect(r.body.carrier).toBeUndefined();
    expect(r.preview.label).toBe("Manual flight");
  });
  it("explains what is wrong", () => {
    expect(buildManual({ ...base, number: "" }, NOW)).toMatchObject({ ok: false });
    expect(buildManual({ ...base, origin: null }, NOW)).toMatchObject({ ok: false });
    expect(buildManual({ ...base, dest: AMS }, NOW)).toMatchObject({ ok: false });
    expect(buildManual({ ...base, depTime: "25:00" }, NOW)).toMatchObject({ ok: false });
    expect(buildManual({ ...base, carrier: "K!", number: "1" }, NOW)).toMatchObject({ ok: false });
  });
});
