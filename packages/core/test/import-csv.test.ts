import { describe, expect, it } from "vitest";
import { iataFromIcao, icaoFromIata } from "../src/airlines.ts";
import {
  ImportFormatError,
  JETWARD_CSV_COLUMNS,
  JETWARD_CSV_VERSION,
  JETWARD_CSV_VERSION_COLUMN,
  LEGACY_CSV_VERSION_COLUMN,
  type MapDeps,
  mapImportCsv,
  stringifyCsv,
} from "../src/import/csv.ts";
import { formatUtcTimestamp, type JetwardCsvExportRow, serializeJetwardCsv } from "../src/index.ts";

const airports = new Map([
  ["AMS", { iata: "AMS", tz: "Europe/Amsterdam", lat: 52.3086, lon: 4.7639 }],
  ["LHR", { iata: "LHR", tz: "Europe/London", lat: 51.47, lon: -0.4543 }],
]);
const deps: MapDeps = {
  iataFromIcao,
  icaoFromIata,
  airport: (iata) => airports.get(iata) ?? null,
};

const headers = [
  JETWARD_CSV_VERSION_COLUMN,
  "Date",
  "Airline",
  "Flight",
  "From",
  "To",
  "Gate Departure (Scheduled)",
  "Gate Arrival (Scheduled)",
  "Notes",
];

describe("shared import CSV contract", () => {
  const exportRow: JetwardCsvExportRow = {
    date: "2026-02-02",
    airline: "KL",
    flight: "1001",
    from: "AMS",
    to: "LHR",
    depTerminal: "2",
    depGate: "D12",
    arrTerminal: "5",
    arrGate: "B7",
    cancelled: true,
    divertedTo: "CDG",
    gateDepartureScheduled: Date.UTC(2026, 1, 2, 8, 0, 0) / 1000,
    gateDepartureActual: Date.UTC(2026, 1, 2, 8, 10, 0) / 1000,
    takeOffScheduled: Date.UTC(2026, 1, 2, 8, 20, 0) / 1000,
    takeOffActual: Date.UTC(2026, 1, 2, 8, 22, 0) / 1000,
    landingScheduled: Date.UTC(2026, 1, 2, 9, 0, 0) / 1000,
    landingActual: Date.UTC(2026, 1, 2, 9, 5, 0) / 1000,
    gateArrivalScheduled: Date.UTC(2026, 1, 2, 9, 10, 0) / 1000,
    gateArrivalActual: Date.UTC(2026, 1, 2, 9, 15, 0) / 1000,
    aircraftType: "Airbus A320",
    tail: "PH-ABC",
    pnr: "ABC123",
    seat: "12A",
    cabin: "Economy",
    reason: "Work",
    notes: '=HYPERLINK("https://example.invalid","line, one")\nsecond "line"',
  };

  it("serializes exact v1 headers and round-trips every supported field", () => {
    const csv = serializeJetwardCsv([exportRow, { ...exportRow, flight: "1002" }]);
    expect(csv.split("\r\n")[0]).toBe(JETWARD_CSV_COLUMNS.join(","));

    const mapped = mapImportCsv(csv, deps);
    expect(mapped.errors).toEqual([]);
    expect(mapped.flights).toHaveLength(2);
    expect(mapped.flights.map((flight) => flight.raw[JETWARD_CSV_VERSION_COLUMN])).toEqual([
      JETWARD_CSV_VERSION,
      JETWARD_CSV_VERSION,
    ]);
    const flight = mapped.flights[0];
    expect(flight).toMatchObject({
      depDate: exportRow.date,
      carrier: exportRow.airline,
      number: exportRow.flight,
      origin: { iata: exportRow.from },
      dest: { iata: exportRow.to },
      depTerminal: exportRow.depTerminal,
      depGate: exportRow.depGate,
      arrTerminal: exportRow.arrTerminal,
      arrGate: exportRow.arrGate,
      cancelled: exportRow.cancelled,
      divertedTo: exportRow.divertedTo,
      depSched: exportRow.gateDepartureScheduled,
      depAct: exportRow.gateDepartureActual,
      rwyDepSched: exportRow.takeOffScheduled,
      rwyDepAct: exportRow.takeOffActual,
      rwyArrSched: exportRow.landingScheduled,
      rwyArrAct: exportRow.landingActual,
      arrSched: exportRow.gateArrivalScheduled,
      arrAct: exportRow.gateArrivalActual,
      aircraftType: exportRow.aircraftType,
      tail: exportRow.tail,
      pnr: exportRow.pnr,
      seat: exportRow.seat,
      cabin: exportRow.cabin,
      reason: exportRow.reason,
      notes: exportRow.notes,
    });
    expect(flight?.raw.Canceled).toBe("true");
  });

  it("serializes null optional values as blank and supports a header-only export", () => {
    const csv = serializeJetwardCsv([
      {
        date: "2026-02-02",
        airline: "KL",
        flight: "1001",
        from: "AMS",
        to: "LHR",
        cancelled: false,
        gateDepartureScheduled: Date.UTC(2026, 1, 2, 8) / 1000,
        gateArrivalScheduled: Date.UTC(2026, 1, 2, 9) / 1000,
        notes: null,
      },
    ]);
    const flight = mapImportCsv(csv, deps).flights[0];
    expect(flight).toMatchObject({
      cancelled: false,
      depTerminal: null,
      depGate: null,
      arrTerminal: null,
      arrGate: null,
      divertedTo: null,
      depAct: null,
      rwyDepSched: null,
      rwyDepAct: null,
      rwyArrSched: null,
      rwyArrAct: null,
      arrAct: null,
      aircraftType: null,
      tail: null,
      pnr: null,
      seat: null,
      cabin: null,
      reason: null,
      notes: null,
    });
    expect(flight?.raw.Notes).toBe("");
    expect(serializeJetwardCsv([])).toBe(JETWARD_CSV_COLUMNS.join(","));
  });

  it("formats finite epoch seconds in UTC and rejects invalid timestamps", () => {
    expect(formatUtcTimestamp(Date.UTC(2026, 0, 2, 3, 4, 5) / 1000)).toBe("2026-01-02T03:04:05Z");
    expect(formatUtcTimestamp(null)).toBeNull();
    expect(() => formatUtcTimestamp(Number.NaN)).toThrow(/finite epoch-second/i);
    expect(() => formatUtcTimestamp(Number.POSITIVE_INFINITY)).toThrow(/finite epoch-second/i);
    expect(() => formatUtcTimestamp(Number.MAX_VALUE)).toThrow(/supported epoch-second range/i);
  });

  it("maps a versioned Jetward row, including quoted commas, quotes and newlines", () => {
    const notes = '=HYPERLINK("https://example.invalid","seat, " & "view")\nSecond line';
    const csv = stringifyCsv(headers, [
      [
        JETWARD_CSV_VERSION,
        "2026-02-02",
        "KL",
        "1001",
        "AMS",
        "LHR",
        "2026-02-02T08:00:00Z",
        "2026-02-02T09:00:00Z",
        notes,
      ],
    ]);
    const mapped = mapImportCsv(csv, deps);

    expect(mapped.source).toBe("csv");
    expect(mapped.rowCount).toBe(1);
    expect(mapped.errors).toEqual([]);
    expect(mapped.flights).toHaveLength(1);
    expect(mapped.flights[0]).toMatchObject({
      carrier: "KL",
      carrierIcao: "KLM",
      depDate: "2026-02-02",
      depSched: Date.UTC(2026, 1, 2, 8) / 1000,
      arrSched: Date.UTC(2026, 1, 2, 9) / 1000,
      notes,
      pnr: null,
    });
  });

  it("still imports an export written under the old marker column (legacy backups)", () => {
    const legacyHeaders = [LEGACY_CSV_VERSION_COLUMN, ...headers.slice(1)];
    const csv = stringifyCsv(legacyHeaders, [
      [
        JETWARD_CSV_VERSION,
        "2026-02-02",
        "KL",
        "1001",
        "AMS",
        "LHR",
        "2026-02-02T08:00:00Z",
        "2026-02-02T09:00:00Z",
        "legacy notes",
      ],
    ]);
    const mapped = mapImportCsv(csv, deps);
    expect(mapped.source).toBe("csv");
    expect(mapped.errors).toEqual([]);
    expect(mapped.flights).toHaveLength(1);
    expect(mapped.flights[0]).toMatchObject({ carrier: "KL", notes: "legacy notes" });
    const bad = csv.replace("\r\n1,", "\r\n9,");
    expect(() => mapImportCsv(bad, deps)).toThrow(/unsupported.*version/i);
  });

  it("counts logical CSV records and stops mapping when a row cap is exceeded", () => {
    const row = [
      JETWARD_CSV_VERSION,
      "2026-02-02",
      "KL",
      "1001",
      "AMS",
      "LHR",
      "2026-02-02T08:00",
      "2026-02-02T09:00",
      "two lines\ninside one record",
    ];
    const csv = stringifyCsv(headers, [row, row]);
    expect(() => mapImportCsv(csv, deps, { maxRows: 1 })).toThrow(
      expect.objectContaining({ rowCount: 2 }),
    );
    expect(mapImportCsv(stringifyCsv(headers, [row]), deps).rowCount).toBe(1);
  });

  it("rejects malformed CSV rather than partially importing it", () => {
    const csv = [
      "Date,Airline,Flight,From,To,Gate Departure (Scheduled),Gate Arrival (Scheduled),Notes",
      '2026-02-02,KLM,1001,AMS,LHR,2026-02-02T08:00,2026-02-02T09:00,"unfinished',
    ].join("\n");
    expect(() => mapImportCsv(csv, deps)).toThrow(ImportFormatError);
  });

  it("keeps valid rows when another row has a mapping error", () => {
    const csv = stringifyCsv(headers, [
      [
        JETWARD_CSV_VERSION,
        "2026-02-02",
        "KL",
        "1001",
        "AMS",
        "LHR",
        "2026-02-02T08:00",
        "2026-02-02T09:00",
        "",
      ],
      [
        JETWARD_CSV_VERSION,
        "2026-02-02",
        "NOT-A-CARRIER",
        "1002",
        "AMS",
        "LHR",
        "2026-02-02T10:00",
        "2026-02-02T11:00",
        "",
      ],
    ]);
    const mapped = mapImportCsv(csv, deps);
    expect(mapped.flights).toHaveLength(1);
    expect(mapped.errors).toMatchObject([
      { line: 3, message: expect.stringMatching(/airline code/) },
    ]);
  });

  it("round-trips text beginning with an apostrophe without stripping user data", () => {
    const csv = stringifyCsv(headers, [
      [
        JETWARD_CSV_VERSION,
        "2026-02-02",
        "KL",
        "1001",
        "AMS",
        "LHR",
        "2026-02-02T08:00:00Z",
        "2026-02-02T09:00:00Z",
        "'=not a formula",
      ],
    ]);
    expect(mapImportCsv(csv, deps).flights[0]?.notes).toBe("'=not a formula");
  });

  it("rejects unsupported Jetward schema versions", () => {
    const csv = stringifyCsv(headers, [
      [
        "2",
        "2026-02-02",
        "KL",
        "1001",
        "AMS",
        "LHR",
        "2026-02-02T08:00:00Z",
        "2026-02-02T09:00:00Z",
        "",
      ],
    ]);
    expect(() => mapImportCsv(csv, deps)).toThrow(ImportFormatError);
    expect(() => mapImportCsv(csv, deps)).toThrow(/unsupported.*version/i);
  });

  it("accepts unmarked Flighty files and converts unzoned times in airport time zones", () => {
    const csv = [
      "Date,Airline,Flight,From,To,Gate Departure (Scheduled),Gate Arrival (Scheduled),Flight Flighty ID",
      "2026-02-02,KLM,1001,AMS,LHR,2026-02-02T08:00,2026-02-02T09:00,flighty-1",
    ].join("\n");
    const mapped = mapImportCsv(csv, deps);
    expect(mapped.source).toBe("flighty");
    expect(mapped.flights[0]).toMatchObject({
      sourceId: "flighty-1",
      depSched: Date.UTC(2026, 1, 2, 7) / 1000,
      arrSched: Date.UTC(2026, 1, 2, 9) / 1000,
    });
  });

  it("rejects seconds above 59 for local and explicit-zone timestamps without normalizing them", () => {
    const csv = [
      "Date,Airline,Flight,From,To,Gate Departure (Scheduled),Gate Arrival (Scheduled)",
      "2026-02-02,KLM,1001,AMS,LHR,2026-02-02T08:00:60,2026-02-02T09:00",
      "2026-02-02,KLM,1002,AMS,LHR,2026-02-02T08:00:60Z,2026-02-02T09:00:00Z",
    ].join("\n");
    const mapped = mapImportCsv(csv, deps);

    expect(mapped.flights).toEqual([]);
    expect(mapped.errors).toHaveLength(2);
    expect(mapped.errors.map((error) => [error.line, error.message])).toEqual([
      [2, 'scheduled departure: "2026-02-02T08:00:60" is not a valid date and time'],
      [3, 'scheduled departure: "2026-02-02T08:00:60Z" is not a valid date and time'],
    ]);
  });

  it("keeps Flighty repeated-hour behavior and rejects a skipped local time", () => {
    const repeated = [
      "Date,Airline,Flight,From,To,Gate Departure (Scheduled),Gate Arrival (Scheduled)",
      "2026-10-25,KLM,1001,AMS,LHR,2026-10-25T02:30,2026-10-25T04:00",
    ].join("\n");
    const skipped = [
      "Date,Airline,Flight,From,To,Gate Departure (Scheduled),Gate Arrival (Scheduled)",
      "2026-03-29,KLM,1001,AMS,LHR,2026-03-29T02:30,2026-03-29T04:00",
    ].join("\n");

    expect(mapImportCsv(repeated, deps).flights[0]?.depSched).toBe(
      Date.UTC(2026, 9, 25, 0, 30) / 1000,
    );
    expect(mapImportCsv(skipped, deps).errors[0]?.message).toMatch(/never happened/);
  });

  it("requires the common flight columns and publishes the complete own-export schema", () => {
    expect(JETWARD_CSV_COLUMNS).toContain("Jetward CSV Version");
    expect(JETWARD_CSV_COLUMNS).toContain("Notes");
    expect(() => mapImportCsv("Date,Airline,From,To\n", deps)).toThrow(/Flight/);
  });
});

describe("the three CSV formats the importer accepts", () => {
  const row: JetwardCsvExportRow = {
    date: "2026-02-02",
    airline: "KL",
    flight: "1001",
    from: "AMS",
    to: "LHR",
    cancelled: false,
    gateDepartureScheduled: Date.UTC(2026, 1, 2, 8, 0) / 1000,
    gateArrivalScheduled: Date.UTC(2026, 1, 2, 9, 0) / 1000,
    notes: "round trip",
  };

  it("own format: the export has its own marker, no third-party id column, and round-trips", () => {
    const csv = serializeJetwardCsv([row]);
    const header = (csv.split("\r\n")[0] ?? "").split(",");
    expect(header[0]).toBe("Jetward CSV Version");
    expect(header.some((h) => /flighty/i.test(h))).toBe(false);
    const mapped = mapImportCsv(csv, deps);
    expect(mapped.source).toBe("csv");
    expect(mapped.errors).toEqual([]);
    expect(mapped.flights[0]).toMatchObject({
      carrier: "KL",
      number: "1001",
      depDate: "2026-02-02",
      depSched: row.gateDepartureScheduled,
      arrSched: row.gateArrivalScheduled,
      notes: "round trip",
      sourceId: null,
    });
  });

  it("old format: a file with the legacy marker column header is still read", () => {
    // Exports written before the rename carry this exact (legacy) marker text.
    const csv = [
      "LightFlogger CSV Version,Date,Airline,Flight,From,To,Gate Departure (Scheduled),Gate Arrival (Scheduled),Notes",
      "1,2026-02-02,KL,1001,AMS,LHR,2026-02-02T08:00:00Z,2026-02-02T09:00:00Z,old backup",
    ].join("\r\n");
    const mapped = mapImportCsv(csv, deps);
    expect(mapped.source).toBe("csv");
    expect(mapped.errors).toEqual([]);
    expect(mapped.flights[0]).toMatchObject({
      carrier: "KL",
      number: "1001",
      depSched: Date.UTC(2026, 1, 2, 8) / 1000,
      notes: "old backup",
    });
  });

  it("third-party format: the unmarked export with its id column is read as such", () => {
    const csv = [
      "Date,Airline,Flight,From,To,Gate Departure (Scheduled),Gate Arrival (Scheduled),Flight Flighty ID",
      "2026-02-02,KLM,1001,AMS,LHR,2026-02-02T08:00,2026-02-02T09:00,3f8a1c52-7d0e-4b0a-9e21-5c7f0b6d4a11",
    ].join("\n");
    const mapped = mapImportCsv(csv, deps);
    expect(mapped.source).toBe("flighty");
    expect(mapped.errors).toEqual([]);
    expect(mapped.flights[0]).toMatchObject({
      sourceId: "3f8a1c52-7d0e-4b0a-9e21-5c7f0b6d4a11",
      depSched: Date.UTC(2026, 1, 2, 7) / 1000, // airport-local time, converted
    });
  });
});
