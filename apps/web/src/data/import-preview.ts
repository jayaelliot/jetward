import type { FlightView } from "@jetward/core";
import {
  flightKey,
  ImportFormatError,
  type ImportSource,
  type MapDeps,
  mapImportCsv,
  planImport,
  type SkipReason,
} from "@jetward/core";

export const MAX_IMPORT_BYTES = 1_048_576;
export const MAX_IMPORT_ROWS = 500;
const TOO_MANY_ROWS = "This file has more than 500 flight rows. Choose a smaller file.";

export type ImportPreviewStatus = "past" | "upcoming" | "duplicate" | "error";

export interface ImportPreviewRow {
  line: number;
  label: string;
  status: ImportPreviewStatus;
  message?: string;
  reason?: SkipReason;
  warnings: string[];
}

export interface ImportPreview {
  /** Detected from the file's columns; the commit request always sends this value. */
  source: ImportSource;
  rows: ImportPreviewRow[];
  counts: {
    past: number;
    upcoming: number;
    duplicate: number;
    warnings: number;
    errors: number;
  };
  committable: number;
}

type ExistingFlight = Pick<FlightView, "carrier" | "number" | "depDate" | "origin" | "role">;

/** Returns a user-facing error without reading the selected file. */
export function importFileSizeError(bytes: number): string | null {
  return bytes > MAX_IMPORT_BYTES ? "Choose a CSV file no larger than 1 MiB." : null;
}

const skipMessage: Record<SkipReason, string> = {
  already_imported: "Already imported",
  already_in_log: "Already in your flight log",
  repeated_in_file: "Repeated in this file",
};

/** Words for a skip reason, from the preview or the server; unknown codes get a neutral text. */
export function skipReasonText(reason: string): string {
  return Object.hasOwn(skipMessage, reason) ? skipMessage[reason as SkipReason] : "Not imported";
}

/** Pure browser-side preview: parse with shared core rules and classify against cached flights. */
export function previewImport(
  csv: string,
  deps: MapDeps,
  existingFlights: readonly ExistingFlight[],
  now: number,
): ImportPreview {
  let mapped: ReturnType<typeof mapImportCsv>;
  try {
    // One bounded parse: the shared parser stops as soon as the file passes the row cap.
    mapped = mapImportCsv(csv, deps, { maxRows: MAX_IMPORT_ROWS });
  } catch (error) {
    if (error instanceof ImportFormatError && (error.rowCount ?? 0) > MAX_IMPORT_ROWS) {
      throw new ImportFormatError(TOO_MANY_ROWS, error.rowCount);
    }
    throw error instanceof ImportFormatError
      ? error
      : new ImportFormatError("This CSV file is malformed.");
  }
  if (mapped.rowCount > MAX_IMPORT_ROWS)
    throw new ImportFormatError(TOO_MANY_ROWS, mapped.rowCount);
  const travellers = existingFlights.filter((flight) => flight.role === "traveller");
  const plan = planImport(
    mapped.flights,
    {
      sourceIds: new Set(),
      keys: new Set(travellers.map((flight) => flightKey(flight))),
    },
    now,
  );

  const warningsByLine = new Map<number, string[]>();
  for (const warning of mapped.warnings) {
    const warnings = warningsByLine.get(warning.line) ?? [];
    warnings.push(warning.message);
    warningsByLine.set(warning.line, warnings);
  }

  const rows: ImportPreviewRow[] = [];
  for (const error of mapped.errors) {
    rows.push({
      line: error.line,
      label: error.label,
      status: "error",
      message: error.message,
      warnings: warningsByLine.get(error.line) ?? [],
    });
  }
  for (const skipped of plan.skipped) {
    rows.push({
      line: skipped.line,
      label: skipped.label,
      status: "duplicate",
      message: skipMessage[skipped.reason],
      reason: skipped.reason,
      warnings: warningsByLine.get(skipped.line) ?? [],
    });
  }
  for (const entry of plan.entries) {
    rows.push({
      line: entry.flight.line,
      label: entry.flight.label,
      status: entry.kind,
      warnings: warningsByLine.get(entry.flight.line) ?? [],
    });
  }
  rows.sort((a, b) => a.line - b.line);

  const counts = {
    past: plan.entries.filter((entry) => entry.kind === "past").length,
    upcoming: plan.entries.filter((entry) => entry.kind === "upcoming").length,
    duplicate: plan.skipped.length,
    warnings: new Set(mapped.warnings.map((warning) => warning.line)).size,
    errors: mapped.errors.length,
  };
  return {
    source: mapped.source,
    rows,
    counts,
    committable: counts.past + counts.upcoming,
  };
}
