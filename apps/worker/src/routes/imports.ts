import {
  flightKey,
  ImportFormatError,
  iataFromIcao,
  icaoFromIata,
  type MapDeps,
  type MappedFlight,
  mapImportCsv,
  type PlanEntry,
  planImport,
  serializeJetwardCsv,
} from "@jetward/core";
import airportRows from "../../../web/public/ref/airports.json";
import { newApp } from "../app.ts";
import { me, requireUser } from "../auth/session.ts";
import { beforeImportCommit } from "../deps.ts";
import { buildRows, buildStatements, randomId, type SharedRow } from "../import/flighty.ts";
import type { Db } from "../lib/db.ts";
import { nowSec } from "../lib/util.ts";

const MAX_BYTES = 1_048_576;
const MAX_ROWS = 500;
const RECENT_BATCHES = 50;

const airports = new Map(
  (airportRows as [string, string, string, string, string, number, number][]).map(
    ([iata, , , , tz, lat, lon]) => [iata, { iata, tz, lat, lon }],
  ),
);
const mapDeps: MapDeps = {
  iataFromIcao,
  icaoFromIata,
  airport: (iata) => airports.get(iata) ?? null,
};

export const imports = newApp();
imports.use("/imports/*", requireUser);
imports.use("/imports", requireUser);

function responseError(
  c: { json: (v: unknown, status?: number) => Response },
  error: string,
  status: number,
) {
  return c.json({ error }, status);
}

async function readBoundedBody(request: Request): Promise<string | "too_large" | "bad_csv"> {
  const reader = request.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BYTES) {
        await reader.cancel();
        return "too_large";
      }
      chunks.push(value);
    }
  } catch {
    return "bad_csv";
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes);
  } catch {
    return "bad_csv";
  }
}

function identityOf(flight: MappedFlight): string {
  return flight.sourceId != null
    ? `source:v1:${flight.sourceId}`
    : `flight:v1:${flightKey(flight)}`;
}

function isUniqueConflict(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /unique constraint failed/i.test(message);
}

imports.post("/imports", async (c) => {
  const sourceValues = new URL(c.req.url).searchParams.getAll("source");
  const source = sourceValues[0];
  if (sourceValues.length !== 1 || (source !== "csv" && source !== "flighty"))
    return responseError(c, "bad_request", 400);

  const declared = c.req.header("Content-Length");
  if (declared != null) {
    if (!/^\d+$/.test(declared)) return responseError(c, "bad_request", 400);
    const declaredBytes = Number(declared);
    if (!Number.isSafeInteger(declaredBytes)) return responseError(c, "bad_request", 400);
    if (declaredBytes > MAX_BYTES) return responseError(c, "too_large", 413);
  }
  const contentType = c.req.header("Content-Type")?.split(";", 1)[0]?.trim().toLowerCase();
  if (contentType !== "text/csv") return responseError(c, "bad_request", 400);

  const csv = await readBoundedBody(c.req.raw);
  if (csv === "too_large") return responseError(c, "too_large", 413);
  if (csv === "bad_csv") return responseError(c, "bad_csv", 400);

  let mapped: ReturnType<typeof mapImportCsv>;
  try {
    mapped = mapImportCsv(csv, mapDeps, { maxRows: MAX_ROWS });
  } catch (error) {
    if (error instanceof ImportFormatError && (error.rowCount ?? 0) > MAX_ROWS) {
      return responseError(c, "too_large", 413);
    }
    if (error instanceof ImportFormatError) return responseError(c, "bad_csv", 400);
    return responseError(c, "bad_csv", 400);
  }
  if (mapped.rowCount > MAX_ROWS) return responseError(c, "too_large", 413);
  if (mapped.source !== source) return responseError(c, "bad_csv", 400);
  const validatedSource = mapped.source;

  if (mapped.flights.length === 0) {
    return c.json(
      {
        batchId: null,
        source: validatedSource,
        imported: 0,
        errors: mapped.errors,
        warnings: mapped.warnings,
        skipped: [],
      },
      422,
    );
  }

  const db = c.var.db;
  const user = me(c);
  const now = nowSec();
  const links = await db.all<{
    flight_id: string;
    import_source_id: string | null;
    import_batch_id: string | null;
    operating_carrier: string;
    flight_number: string;
    dep_date: string;
    origin_iata: string;
  }>(
    `SELECT uf.flight_id, uf.import_source_id, uf.import_batch_id,
            f.operating_carrier, f.flight_number, f.dep_date, f.origin_iata
     FROM user_flight uf JOIN flight f ON f.id = uf.flight_id WHERE uf.user_id = ?`,
    user.id,
  );
  const claimRows = await db.all<{ identity: string }>(
    "SELECT identity FROM user_import_identity WHERE user_id = ?",
    user.id,
  );
  const sourceIds = new Set(links.flatMap((r) => (r.import_source_id ? [r.import_source_id] : [])));
  // Matching is source-first: Flighty-linked rows are matched by source ID, not canonical identity.
  // Canonical import claims are consulted only for source-less generic rows; manual/log links
  // remain canonical matches for either source through planImport's existing behavior.
  const keys = new Set(
    links
      .filter((r) => r.import_source_id == null && r.import_batch_id == null)
      .map((r) =>
        flightKey({
          carrier: r.operating_carrier,
          number: r.flight_number,
          depDate: r.dep_date,
          origin: { iata: r.origin_iata },
        } as MappedFlight),
      ),
  );
  const canonicalClaims = new Set<string>();
  for (const { identity } of claimRows) {
    if (identity.startsWith("source:v1:")) sourceIds.add(identity.slice("source:v1:".length));
    if (identity.startsWith("flight:v1:")) {
      canonicalClaims.add(identity.slice("flight:v1:".length));
    }
  }
  const canonicalClaimDuplicates = mapped.flights.filter(
    (f) => f.sourceId == null && canonicalClaims.has(flightKey(f)),
  );
  const candidates = mapped.flights.filter(
    (f) => f.sourceId != null || !canonicalClaims.has(flightKey(f)),
  );
  const plan = planImport(candidates, { sourceIds, keys }, now);
  plan.skipped.push(
    ...canonicalClaimDuplicates.map((f) => ({
      line: f.line,
      label: f.label,
      reason: "already_imported" as const,
    })),
  );
  plan.skipped.sort((a, b) => a.line - b.line);

  const upcomingKeys = [
    ...new Set(plan.entries.filter((e) => e.kind === "upcoming").map((e) => flightKey(e.flight))),
  ];
  const sharedRows = upcomingKeys.length
    ? await db.all<SharedRow>(
        `SELECT * FROM flight WHERE manual_owner_id IS NULL AND canonical_key IN (${upcomingKeys.map(() => "?").join(",")})`,
        ...upcomingKeys,
      )
    : [];
  const shared = new Map(sharedRows.map((row) => [row.canonical_key, row]));
  const linkedIds = new Set(links.map((r) => r.flight_id));
  const filteredEntries: PlanEntry[] = [];
  const upcomingAcceptedKeys = new Set<string>();
  for (const entry of plan.entries) {
    const key = flightKey(entry.flight);
    const currentShared = entry.kind === "upcoming" ? shared.get(key) : undefined;
    if (
      entry.kind === "upcoming" &&
      ((currentShared && linkedIds.has(currentShared.id)) || upcomingAcceptedKeys.has(key))
    ) {
      plan.skipped.push({
        line: entry.flight.line,
        label: entry.flight.label,
        reason:
          currentShared && linkedIds.has(currentShared.id) ? "already_in_log" : "repeated_in_file",
      });
    } else {
      filteredEntries.push(entry);
      if (entry.kind === "upcoming") upcomingAcceptedKeys.add(key);
    }
  }

  if (filteredEntries.length === 0) {
    return c.json({
      batchId: null,
      source: validatedSource,
      imported: 0,
      errors: mapped.errors,
      warnings: mapped.warnings,
      skipped: plan.skipped,
    });
  }

  const batchId = randomId();
  const set = buildRows(filteredEntries, {
    batchId,
    userId: user.id,
    now,
    newId: randomId,
    shared,
  });
  // Claims are made for the identities accepted by the plan. Ordinary UNIQUE inserts intentionally
  // fail the complete D1 batch on a concurrent winner.
  const identities = [...new Set(filteredEntries.map((e) => identityOf(e.flight)))];
  const sql = buildStatements(set, {
    batchId,
    userId: user.id,
    now,
    source: validatedSource,
    identities,
  });
  try {
    await beforeImportCommit();
    await db.batch(sql.map((statement) => db.stmt(statement)));
  } catch (error) {
    if (isUniqueConflict(error)) return responseError(c, "conflict", 409);
    throw error;
  }
  return c.json(
    {
      batchId,
      source: validatedSource,
      imported: filteredEntries.length,
      errors: mapped.errors,
      warnings: mapped.warnings,
      skipped: plan.skipped,
    },
    201,
  );
});

/** The exported columns, named one by one: never `f.*`, `import_raw_json` or other users' rows. */
interface ExportRow {
  dep_date: string;
  operating_carrier: string;
  flight_number: string;
  origin_iata: string;
  dest_iata: string;
  dep_terminal: string | null;
  dep_gate: string | null;
  arr_terminal: string | null;
  arr_gate: string | null;
  status: string;
  diverted_to: string | null;
  dep_gate_sched: number | null;
  dep_gate_act: number | null;
  dep_rwy_sched: number | null;
  dep_rwy_act: number | null;
  arr_rwy_sched: number | null;
  arr_rwy_act: number | null;
  arr_gate_sched: number | null;
  arr_gate_act: number | null;
  aircraft_type: string | null;
  tail: string | null;
  pnr: string | null;
  seat: string | null;
  cabin: string | null;
  reason: string | null;
  notes: string | null;
}

// Manual flights saved without an airline or flight number export those cells blank; the generic
// importer then reports them as row errors. Nothing is invented to make them importable.
imports.get("/imports/export.csv", async (c) => {
  const rows = await c.var.db.all<ExportRow>(
    `SELECT f.dep_date, f.operating_carrier, f.flight_number, f.origin_iata, f.dest_iata,
            f.dep_terminal, f.dep_gate, f.arr_terminal, f.arr_gate, f.status, f.diverted_to,
            f.dep_gate_sched, f.dep_gate_act, f.dep_rwy_sched, f.dep_rwy_act,
            f.arr_rwy_sched, f.arr_rwy_act, f.arr_gate_sched, f.arr_gate_act,
            f.aircraft_type, f.tail,
            uf.pnr, uf.seat, uf.cabin, uf.reason, uf.notes
     FROM user_flight uf JOIN flight f ON f.id = uf.flight_id
     WHERE uf.user_id = ? AND uf.role = 'traveller'
     ORDER BY f.dep_date, f.dep_gate_sched, f.operating_carrier, f.flight_number`,
    me(c).id,
  );
  const csv = serializeJetwardCsv(
    rows.map((r) => ({
      date: r.dep_date,
      airline: r.operating_carrier,
      flight: r.flight_number,
      from: r.origin_iata,
      to: r.dest_iata,
      depTerminal: r.dep_terminal,
      depGate: r.dep_gate,
      arrTerminal: r.arr_terminal,
      arrGate: r.arr_gate,
      cancelled: r.status === "cancelled",
      divertedTo: r.diverted_to,
      gateDepartureScheduled: r.dep_gate_sched,
      gateDepartureActual: r.dep_gate_act,
      takeOffScheduled: r.dep_rwy_sched,
      takeOffActual: r.dep_rwy_act,
      landingScheduled: r.arr_rwy_sched,
      landingActual: r.arr_rwy_act,
      gateArrivalScheduled: r.arr_gate_sched,
      gateArrivalActual: r.arr_gate_act,
      aircraftType: r.aircraft_type,
      tail: r.tail,
      pnr: r.pnr,
      seat: r.seat,
      cabin: r.cabin,
      reason: r.reason,
      notes: r.notes,
    })),
  );
  const day = new Date(nowSec() * 1000).toISOString().slice(0, 10);
  return c.body(csv, 200, {
    "Content-Type": "text/csv; charset=utf-8",
    "Content-Disposition": `attachment; filename="jetward-flights-${day}.csv"`,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  });
});

imports.get("/imports/batches", async (c) => {
  const rows = await c.var.db.all<{
    id: string;
    source: "csv" | "flighty";
    row_count: number;
    created_at: number;
    undone_at: number | null;
  }>(
    `SELECT id, source, row_count, created_at, undone_at FROM import_batch
     WHERE user_id = ? ORDER BY created_at DESC LIMIT ?`,
    me(c).id,
    RECENT_BATCHES,
  );
  return c.json({
    batches: rows.map((row) => ({
      id: row.id,
      source: row.source,
      rowCount: row.row_count,
      createdAt: row.created_at,
      undoneAt: row.undone_at,
    })),
  });
});

imports.post("/imports/batches/:id/undo", async (c) => {
  const db: Db = c.var.db;
  const userId = me(c).id;
  const batchId = c.req.param("id");
  const batch = await db.first<{ undone_at: number | null }>(
    "SELECT undone_at FROM import_batch WHERE id = ? AND user_id = ?",
    batchId,
    userId,
  );
  if (!batch) return responseError(c, "not_found", 404);
  if (batch.undone_at != null) return c.json({ batchId, undone: true, removed: 0 });
  const count = await db.first<{ n: number }>(
    "SELECT COUNT(*) AS n FROM user_flight WHERE user_id = ? AND import_batch_id = ?",
    userId,
    batchId,
  );
  await db.batch([
    db.stmt(
      `DELETE FROM flight
       WHERE manual_owner_id = ?
         AND EXISTS (SELECT 1 FROM user_flight own WHERE own.flight_id = flight.id AND own.user_id = ? AND own.import_batch_id = ?)
         AND NOT EXISTS (SELECT 1 FROM user_flight remaining WHERE remaining.flight_id = flight.id AND NOT (remaining.user_id = ? AND remaining.import_batch_id = ?))`,
      userId,
      userId,
      batchId,
      userId,
      batchId,
    ),
    db.stmt("DELETE FROM user_flight WHERE user_id = ? AND import_batch_id = ?", userId, batchId),
    db.stmt("DELETE FROM user_import_identity WHERE user_id = ? AND batch_id = ?", userId, batchId),
    db.stmt(
      "UPDATE import_batch SET undone_at = ? WHERE id = ? AND user_id = ? AND undone_at IS NULL",
      nowSec(),
      batchId,
      userId,
    ),
  ]);
  return c.json({ batchId, undone: true, removed: count?.n ?? 0 });
});
