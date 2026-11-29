import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  addFlightDirty,
  candidateStatus,
  emptyManual,
  manualTouched,
} from "../src/lib/add-flight.ts";
import { resetFakeDb } from "./fake-idb.ts";

vi.mock("../src/data/db.ts", () => import("./fake-idb.ts").then((m) => m.dbModule()));

const { addManual } = await import("../src/data/outbox.ts");
const { buildManual } = await import("../src/lib/manual.ts");
const { getState, setState } = await import("../src/data/store.ts");

const TODAY = "2026-11-08";
const AMS = { iata: "AMS", tz: "Europe/Amsterdam", lat: 52.3, lon: 4.76 };
const LHR = { iata: "LHR", tz: "Europe/London", lat: 51.47, lon: -0.45 };

beforeEach(() => {
  resetFakeDb();
  setState({ flights: [], alerts: [], lastSyncAt: null, pending: 0 });
  vi.stubGlobal("fetch", () => Promise.reject(new TypeError("offline")));
});

afterEach(() => vi.unstubAllGlobals());

describe("addFlightDirty (ask before discarding)", () => {
  it("is clean for an untouched form", () => {
    expect(addFlightDirty("form", "", emptyManual(TODAY), TODAY)).toBe(false);
    expect(addFlightDirty("form", "   ", emptyManual(TODAY), TODAY)).toBe(false);
  });
  it("is dirty once a flight number is typed, also while looking it up", () => {
    expect(addFlightDirty("form", "KL 1521", emptyManual(TODAY), TODAY)).toBe(true);
    expect(addFlightDirty("looking", "KL 1521", emptyManual(TODAY), TODAY)).toBe(true);
  });
  it("is dirty on a found flight that is not added yet", () => {
    expect(addFlightDirty("pick", "", emptyManual(TODAY), TODAY)).toBe(true);
    expect(addFlightDirty("adding", "", emptyManual(TODAY), TODAY)).toBe(true);
  });
  it("follows the manual fields, including the airport step in the middle of it", () => {
    expect(addFlightDirty("manual", "KL 1", emptyManual(TODAY), TODAY)).toBe(false);
    const m = { ...emptyManual(TODAY), origin: AMS };
    expect(addFlightDirty("manual", "", m, TODAY)).toBe(true);
    expect(addFlightDirty("airport", "", m, TODAY)).toBe(true);
    expect(addFlightDirty("airport", "", emptyManual(TODAY), TODAY)).toBe(false);
  });
});

describe("manualTouched", () => {
  it("sees any field, and a changed date", () => {
    const base = emptyManual(TODAY);
    expect(manualTouched(base, TODAY)).toBe(false);
    expect(manualTouched({ ...base, carrier: "KL" }, TODAY)).toBe(true);
    expect(manualTouched({ ...base, tail: " " }, TODAY)).toBe(false);
    expect(manualTouched({ ...base, depTime: "10:30" }, TODAY)).toBe(true);
    expect(manualTouched({ ...base, date: "2026-11-01" }, TODAY)).toBe(true);
  });
});

describe("candidateStatus", () => {
  it("always gives a word and a tone", () => {
    expect(candidateStatus("scheduled")).toEqual({ tone: "neutral", text: "Scheduled" });
    expect(candidateStatus("departed")).toEqual({ tone: "ok", text: "In the air", live: true });
    expect(candidateStatus("cancelled").tone).toBe("bad");
    expect(candidateStatus("diverted").text).toBe("Diverted");
    expect(candidateStatus("something new").text).toBe("Scheduled");
  });
});

describe("manual add store update", () => {
  it("shows the temporary flight and pending count from the cache", async () => {
    const result = buildManual(
      {
        carrier: "",
        number: "",
        date: TODAY,
        origin: AMS,
        dest: LHR,
        depTime: "10:00",
        arrTime: "10:30",
        aircraftType: "",
        tail: "",
      },
      Date.parse("2026-11-08T00:00:00Z") / 1000,
    );
    if (!result.ok) throw new Error(result.error);

    const tempId = await addManual(result.body, result.preview);

    expect(getState().flights).toHaveLength(1);
    expect(getState().flights[0]).toMatchObject({
      id: tempId,
      origin: { iata: "AMS" },
      dest: { iata: "LHR" },
    });
    expect(getState().pending).toBe(1);
  });
});
