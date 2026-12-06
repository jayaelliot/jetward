// Writes apps/web/public/ref/runways.json and navaids.json from OurAirports (public domain).
// Run with `pnpm ref:airport-detail`. Needs apps/web/public/ref/airports.json (build-airports.mjs).
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildNavaids, buildRunways } from "./airport-detail.mjs";
import { parseCsv } from "./csv.mjs";

const BASE = "https://davidmegginson.github.io/ourairports-data/";
const refDir = resolve(dirname(fileURLToPath(import.meta.url)), "../../apps/web/public/ref");

async function csv(name) {
  const response = await fetch(`${BASE}${name}`);
  if (!response.ok) throw new Error(`Download failed (${response.status}): ${BASE}${name}`);
  return parseCsv(await response.text());
}

async function main() {
  const airportList = JSON.parse(await readFile(resolve(refDir, "airports.json"), "utf8"));
  const iataSet = new Set(airportList.map((row) => row[0]));
  const [airports, runwayRows, navaidRows] = await Promise.all([
    csv("airports.csv"),
    csv("runways.csv"),
    csv("navaids.csv"),
  ]);

  const runways = buildRunways(runwayRows, airports, iataSet);
  const navaids = buildNavaids(navaidRows);
  if (Object.keys(runways).length === 0) throw new Error("No runways were produced");
  if (navaids.length === 0) throw new Error("No navaids were produced");

  await mkdir(refDir, { recursive: true });
  for (const [file, value] of [
    ["runways.json", runways],
    ["navaids.json", navaids],
  ]) {
    const json = JSON.stringify(value);
    await writeFile(resolve(refDir, file), `${json}\n`, "utf8");
    console.log(`Wrote ${file} (${Buffer.byteLength(json, "utf8")} bytes)`);
  }
  console.log(`${Object.keys(runways).length} airports with runways, ${navaids.length} navaids.`);
}

await main();
