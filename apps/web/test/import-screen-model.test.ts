import type { FlightView } from "@jetward/core";
import { describe, expect, it } from "vitest";
import { importFileSizeError, previewImport, skipReasonText } from "../src/data/import-preview.ts";

const deps = {
  iataFromIcao: (icao: string) => (icao === "ZZZ" ? "ZZ" : null),
  icaoFromIata: (iata: string) => (iata === "ZZ" ? "ZZZ" : null),
  airport: (iata: string) =>
    iata === "AAA"
      ? { iata, tz: "UTC", lat: 0, lon: 0 }
      : iata === "BBB"
        ? { iata, tz: "UTC", lat: 0, lon: 1 }
        : null,
};

function row(number: string, date: string, dep: string, arr: string) {
  return `${date},ZZZ,${number},AAA,BBB,${date}T${dep},${date}T${arr}`;
}

const csv = [
  "Date,Airline,Flight,From,To,Gate Departure (Scheduled),Gate Arrival (Scheduled)",
  row("1000", "2020-01-01", "08:00", "09:00"),
  row("1001", "2030-01-01", "08:00", "09:00"),
  row("1002", "2020-01-02", "08:00", "09:00"),
  row("1003", "2030-01-03", "08:00", "08:05"),
  row("1000", "2020-01-01", "08:00", "09:00"),
  "2020-01-01,,1004,AAA,BBB,2020-01-01T08:00,2020-01-01T09:00",
].join("\n");

function existingFlight(
  number: string,
): Pick<FlightView, "carrier" | "number" | "depDate" | "origin" | "role"> {
  return {
    carrier: "ZZ",
    number,
    depDate: "2020-01-02",
    origin: { iata: "AAA", tz: "UTC", lat: 0, lon: 0 },
    role: "traveller",
  };
}

describe("import preview model", () => {
  it("classifies past, upcoming, duplicate, warning, and error rows", () => {
    const preview = previewImport(csv, deps, [existingFlight("1002")], Date.UTC(2026, 0, 1) / 1000);

    expect(preview.counts).toEqual({
      past: 1,
      upcoming: 2,
      duplicate: 2,
      warnings: 1,
      errors: 1,
    });
    expect(preview.rows.map((item) => item.status)).toEqual([
      "past",
      "upcoming",
      "duplicate",
      "upcoming",
      "duplicate",
      "error",
    ]);
    expect(preview.rows[3]?.warnings).toHaveLength(1);
    expect(preview.rows[5]?.message).toContain("no airline code");
  });

  it("rejects more than 500 logical flight rows", () => {
    const manyRows = [
      "Date,Airline,Flight,From,To,Gate Departure (Scheduled),Gate Arrival (Scheduled)",
      ...Array.from({ length: 501 }, (_, i) => row(String(i), "2030-01-01", "08:00", "09:00")),
    ].join("\n");
    expect(() => previewImport(manyRows, deps, [], 0)).toThrow(/500 flight rows/);
  });

  it("stops at the row cap inside the one shared parse, before a later malformed row", () => {
    // Row 502 never closes its quote: a full first parse would report that instead of the cap.
    const capped = [
      "Date,Airline,Flight,From,To,Gate Departure (Scheduled),Gate Arrival (Scheduled)",
      ...Array.from({ length: 501 }, (_, i) => row(String(i), "2030-01-01", "08:00", "09:00")),
      '"unfinished',
    ].join("\n");
    expect(() => previewImport(capped, deps, [], 0)).toThrow(/500 flight rows/);
  });

  it("detects the file source from its columns", () => {
    const flighty = [
      "Date,Airline,Flight,From,To,Gate Departure (Scheduled),Gate Arrival (Scheduled),Flight Flighty ID",
      `${row("1000", "2030-01-01", "08:00", "09:00")},flighty-id-1`,
    ].join("\n");
    const jetward = [
      "Jetward CSV Version,Date,Airline,Flight,From,To,Gate Departure (Scheduled),Gate Arrival (Scheduled)",
      `1,${row("1000", "2030-01-01", "08:00", "09:00")}`,
    ].join("\n");
    expect(previewImport(flighty, deps, [], 0).source).toBe("flighty");
    expect(previewImport(jetward, deps, [], 0).source).toBe("csv");
    // Backups written before the rename carry the old marker column and must still import.
    const legacy = jetward.replace("Jetward CSV Version", "LightFlogger CSV Version");
    expect(previewImport(legacy, deps, [], 0).source).toBe("csv");
    expect(previewImport(legacy, deps, [], 0).rows).toHaveLength(1);
    expect(previewImport(csv, deps, [], 0).source).toBe("csv");
  });

  it("surfaces malformed and unsupported-version files as file-level errors", () => {
    expect(() => previewImport('Date,Airline\n"unfinished', deps, [], 0)).toThrow(
      /quote is not closed/,
    );
    const unsupported = [
      "Jetward CSV Version,Date,Airline,Flight,From,To,Gate Departure (Scheduled),Gate Arrival (Scheduled)",
      "2,2030-01-01,ZZZ,1000,AAA,BBB,2030-01-01T08:00,2030-01-01T09:00",
    ].join("\n");
    expect(() => previewImport(unsupported, deps, [], 0)).toThrow(
      /Unsupported Jetward CSV version/,
    );
  });

  it("checks the file byte limit before the caller reads it", () => {
    expect(importFileSizeError(1_048_576)).toBeNull();
    expect(importFileSizeError(1_048_577)).toContain("1 MiB");
  });

  it("words server skip reasons like the preview and never shows a raw code", () => {
    expect(skipReasonText("repeated_in_file")).toBe("Repeated in this file");
    expect(skipReasonText("already_in_log")).toBe("Already in your flight log");
    expect(skipReasonText("something_new")).toBe("Not imported");
  });
});
