import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { cleanCity } from "./airport-cities.mjs";
import { parseCsv } from "./csv.mjs";

const SOURCES = [
  ["https://davidmegginson.github.io/ourairports-data/airports.csv", "airports.csv"],
  ["https://raw.githubusercontent.com/mwgg/Airports/master/airports.json", "timezones.json"],
];
const outputPath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../apps/web/public/ref/airports.json",
);

function timezoneIndexes(data) {
  const byIcao = new Map();
  const byIata = new Map();
  for (const entry of Object.values(data)) {
    if (!entry || typeof entry !== "object") continue;
    const tz = typeof entry.tz === "string" ? entry.tz.trim() : "";
    if (!tz) continue;
    if (typeof entry.icao === "string" && entry.icao.trim()) {
      const code = entry.icao.trim().toUpperCase();
      if (!byIcao.has(code)) byIcao.set(code, tz);
    }
    if (typeof entry.iata === "string" && entry.iata.trim()) {
      const code = entry.iata.trim().toUpperCase();
      if (!byIata.has(code)) byIata.set(code, tz);
    }
  }
  return { byIcao, byIata };
}

function isValidTimeZone(timeZone, cache) {
  if (cache.has(timeZone)) return cache.get(timeZone);
  try {
    new Intl.DateTimeFormat("en", { timeZone });
    cache.set(timeZone, true);
  } catch {
    cache.set(timeZone, false);
  }
  return cache.get(timeZone);
}

function buildRows(csv, timezoneData) {
  const { byIcao, byIata } = timezoneIndexes(timezoneData);
  const validZones = new Map();
  let skippedWithoutZone = 0;
  const rows = [];

  for (const airport of csv) {
    const iata = airport.iata_code.trim().toUpperCase();
    const includedType =
      airport.type === "large_airport" ||
      airport.type === "medium_airport" ||
      (airport.type === "small_airport" &&
        airport.scheduled_service.trim().toLowerCase() === "yes");
    if (!/^[A-Z]{3}$/.test(iata) || !includedType) continue;

    const icao = airport.icao_code.trim().toUpperCase();
    const timeZone = byIcao.get(icao) ?? byIata.get(iata);
    if (!timeZone || !isValidTimeZone(timeZone, validZones)) {
      skippedWithoutZone += 1;
      continue;
    }

    const lat = Number(airport.latitude_deg);
    const lon = Number(airport.longitude_deg);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;

    rows.push([
      iata,
      airport.name.trim(),
      cleanCity(iata, airport.municipality.trim()),
      airport.iso_country.trim().toUpperCase(),
      timeZone,
      Math.round(lat * 10_000) / 10_000,
      Math.round(lon * 10_000) / 10_000,
    ]);
  }

  rows.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return { rows, skippedWithoutZone };
}

async function download(url, path) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Download failed (${response.status}): ${url}`);
  await writeFile(path, await response.text(), "utf8");
}

async function main() {
  const tempDir = await mkdtemp(resolve(tmpdir(), "jetward-airports-"));
  try {
    const sourcePaths = SOURCES.map(([, filename]) => resolve(tempDir, filename));
    await Promise.all(SOURCES.map(([url], index) => download(url, sourcePaths[index])));

    const csv = parseCsv(await readFile(sourcePaths[0], "utf8"));
    const timezones = JSON.parse(await readFile(sourcePaths[1], "utf8"));
    const { rows, skippedWithoutZone } = buildRows(csv, timezones);
    if (rows.length === 0) throw new Error("No airports with valid time zones were produced");

    const json = JSON.stringify(rows);
    const size = Buffer.byteLength(json, "utf8");
    if (size > 600_000) throw new Error(`Airport bundle exceeds 600 kB (${size} bytes)`);

    await mkdir(dirname(outputPath), { recursive: true });
    await writeFile(outputPath, `${json}\n`, "utf8");
    console.log(
      `Wrote ${rows.length} airports (${size} bytes); skipped ${skippedWithoutZone} without a valid time zone.`,
    );
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}

await main();
