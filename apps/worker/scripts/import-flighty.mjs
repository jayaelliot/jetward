#!/usr/bin/env node
// One-time import of a Flighty CSV export (your own) into one user's flight log.
// Usage (run from apps/worker):
//   node scripts/import-flighty.mjs <local|production> <path-to-csv> <user-id> [--apply]
// Without --apply it is a DRY RUN: it only reads the database and prints what would happen.
// With --apply it writes one SQL file through `wrangler d1 execute`, creating one import_batch row
// (source 'flighty'); every imported link carries its id, so the import can be removed again.
//
// - Past flights become completed, private flights in the log (like manual flights, never polled).
// - Upcoming flights become shared flights exactly as the add-flight path makes them (canonical key,
//   first-seen times, notified state, next_poll_at / next_adsb_at), so the normal poller tracks
//   them. No AeroDataBox call is made here; a flight departing within a day gets its first poll at
//   the next cron tick, later ones at their usual stages.
// - Skipped: rows already imported (Flighty id) or already in the log (date + airline + number +
//   origin). The whole raw CSV row is kept as JSON on the link (user_flight.import_raw_json).
//
// To undo one import (the batch id is printed by --apply; also: SELECT id FROM import_batch):
//   pnpm exec wrangler d1 execute DB --remote --env production --command "<undo SQL below>"
//   (the script prints the exact command for the batch it created.)
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalKey, iataFromIcao, icaoFromIata } from "@jetward/core";
import {
  buildRows,
  buildSql,
  ImportFormatError,
  mapFlightyCsv,
  planImport,
  randomId,
  undoSql,
} from "../src/import/flighty.ts";

const workerDir = fileURLToPath(new URL("..", import.meta.url));
const airportsFile = fileURLToPath(new URL("../../web/public/ref/airports.json", import.meta.url));

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const [envName, csvPath, userId] = args.filter((a) => !a.startsWith("--"));
if (
  !["local", "production"].includes(envName ?? "") ||
  !csvPath ||
  !/^[A-Za-z0-9_-]{6,64}$/.test(userId ?? "")
) {
  console.error(
    "usage: node scripts/import-flighty.mjs <local|production> <path-to-csv> <user-id> [--apply]",
  );
  process.exit(1);
}

const where = envName === "local" ? ["--local"] : ["--remote", "--env", envName];
function d1(sqlArgs) {
  return execFileSync(
    "pnpm",
    ["exec", "wrangler", "d1", "execute", "DB", ...sqlArgs, ...where, "--json", "--yes"],
    {
      cwd: workerDir,
      encoding: "utf8",
      maxBuffer: 256 * 1024 * 1024,
      stdio: ["ignore", "pipe", "inherit"],
    },
  );
}
function query(sql) {
  const out = d1(["--command", sql]);
  const parsed = JSON.parse(out.slice(out.indexOf("[")));
  return parsed.flatMap((r) => r.results ?? []);
}
const quote = (s) => `'${String(s).replaceAll("'", "''")}'`;

// ---- Reference data ----
const airports = new Map(
  JSON.parse(readFileSync(airportsFile, "utf8")).map(([iata, , , , tz, lat, lon]) => [
    iata,
    { iata, tz, lat, lon },
  ]),
);
const deps = { iataFromIcao, icaoFromIata, airport: (iata) => airports.get(iata) ?? null };

// ---- Read the file and the database ----
let mapped;
try {
  mapped = mapFlightyCsv(readFileSync(csvPath, "utf8"), deps);
} catch (e) {
  if (e instanceof ImportFormatError) {
    console.error(e.message);
    process.exit(1);
  }
  throw e;
}

const user = query(`SELECT id FROM user WHERE id = ${quote(userId)} AND deleted_at IS NULL`)[0];
if (!user) {
  console.error(`No active user with id ${userId} in the ${envName} database.`);
  process.exit(1);
}

const links = query(
  `SELECT f.canonical_key, f.manual_owner_id, f.operating_carrier, f.flight_number, f.dep_date,
          f.origin_iata, uf.marketing_carrier, uf.marketing_number, uf.import_source_id
   FROM user_flight uf JOIN flight f ON f.id = uf.flight_id WHERE uf.user_id = ${quote(userId)}`,
);
const existing = { sourceIds: new Set(), keys: new Set() };
for (const l of links) {
  if (l.import_source_id) existing.sourceIds.add(l.import_source_id);
  if (l.manual_owner_id == null) existing.keys.add(l.canonical_key);
  else if (l.operating_carrier) {
    existing.keys.add(
      canonicalKey(l.operating_carrier, l.flight_number, l.dep_date, l.origin_iata),
    );
  }
  if (l.marketing_carrier && l.marketing_number) {
    existing.keys.add(
      canonicalKey(l.marketing_carrier, l.marketing_number, l.dep_date, l.origin_iata),
    );
  }
}

const now = Math.floor(Date.now() / 1000);
const plan = planImport(mapped.flights, existing, now);
const upcomingKeys = plan.entries
  .filter((e) => e.kind === "upcoming")
  .map((e) =>
    canonicalKey(e.flight.carrier, e.flight.number, e.flight.depDate, e.flight.origin.iata),
  );
const shared = new Map();
if (upcomingKeys.length > 0) {
  const rows = query(
    `SELECT * FROM flight WHERE manual_owner_id IS NULL AND canonical_key IN (${upcomingKeys.map(quote).join(", ")})`,
  );
  for (const r of rows) shared.set(r.canonical_key, r);
}

const batchId = randomId();
const set = buildRows(plan.entries, { batchId, userId, now, newId: randomId, shared });

// ---- Summary (flight number, date and route only) ----
const iso = (t) =>
  t == null ? "-" : `${new Date(t * 1000).toISOString().slice(0, 16).replace("T", " ")}Z`;
const upcoming = plan.entries.filter((e) => e.kind === "upcoming");
const past = plan.entries.filter((e) => e.kind === "past");
const reasons = {
  already_imported: "already imported before",
  already_in_log: "already in the log",
  repeated_in_file: "repeated in the file",
};
console.log(`Flighty import ${apply ? "(APPLY)" : "(dry run)"} into ${envName}, user ${userId}`);
console.log(
  `  Rows in the file:                    ${mapped.flights.length + mapped.errors.length}`,
);
console.log(`  New past flights (go in the log):    ${past.length}`);
console.log(`  New upcoming flights (tracked):      ${upcoming.length}`);
console.log(`  Duplicates skipped:                  ${plan.skipped.length}`);
console.log(`  Rows with errors (not imported):     ${mapped.errors.length}`);
if (upcoming.length) {
  console.log("\nUpcoming (tracked from the normal schedule):");
  for (const e of upcoming) {
    const row = set.flights.find(
      (f) =>
        f.canonical_key ===
        canonicalKey(e.flight.carrier, e.flight.number, e.flight.depDate, e.flight.origin.iata),
    );
    const note = row ? `first poll ${iso(row.next_poll_at)}` : "joins an existing shared flight";
    console.log(`  ${e.flight.label}: ${note}`);
  }
}
const estimated = past.concat(upcoming).filter((e) => e.flight.arrivalEstimated);
if (estimated.length) {
  console.log("\nNo arrival time in the export; one was estimated from the distance:");
  for (const e of estimated) console.log(`  ${e.flight.label}`);
}
if (plan.skipped.length) {
  console.log("\nSkipped:");
  for (const s of plan.skipped) console.log(`  line ${s.line}: ${s.label} (${reasons[s.reason]})`);
}
if (mapped.errors.length) {
  console.log("\nRow errors:");
  for (const e of mapped.errors) console.log(`  line ${e.line}: ${e.label}: ${e.message}`);
}
if (mapped.warnings.length) {
  console.log("\nWarnings (imported as they are; check the times):");
  for (const w of mapped.warnings) console.log(`  line ${w.line}: ${w.label}: ${w.message}`);
}

if (!apply) {
  console.log("\nDry run only. Nothing was written. Add --apply to write it.");
  process.exit(0);
}
if (plan.entries.length === 0) {
  console.log("\nNothing to write.");
  process.exit(0);
}

// ---- Apply ----
const dir = mkdtempSync(join(tmpdir(), "flighty-import-"));
const file = join(dir, "import.sql");
try {
  writeFileSync(file, buildSql(set, { batchId, userId, now }), { mode: 0o600 });
  d1(["--file", file]);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
const written = query(
  `SELECT COUNT(*) AS n FROM user_flight WHERE import_batch_id = ${quote(batchId)}`,
)[0]?.n;
console.log(
  `\nWrote import batch ${batchId}: ${written} flights linked (expected ${set.links.length}).`,
);
console.log("To undo it, run from apps/worker:");
console.log(
  `  pnpm exec wrangler d1 execute DB ${where.join(" ")} --command ${JSON.stringify(undoSql(batchId))}`,
);
