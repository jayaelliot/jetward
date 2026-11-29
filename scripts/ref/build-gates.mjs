// Writes apps/web/public/ref/gates.json: every OpenStreetMap `aeroway=gate` node as [ref, lat, lon].
// Data: OpenStreetMap contributors, ODbL (credited on the Credits page). Run with `pnpm ref:gates`.
// One Overpass query; the file is committed, so this is a rare, manual refresh.
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildGates } from "./airport-detail.mjs";

const ENDPOINT = "https://overpass-api.de/api/interpreter";
const QUERY = '[out:json][timeout:180];node["aeroway"="gate"];out;';
const refDir = resolve(dirname(fileURLToPath(import.meta.url)), "../../apps/web/public/ref");

async function main() {
  const response = await fetch(ENDPOINT, {
    method: "POST",
    headers: {
      "User-Agent": "ref-data-build/1.0 (one-off dataset build)",
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ data: QUERY }),
  });
  if (!response.ok) throw new Error(`Overpass failed (${response.status})`);
  const { elements } = await response.json();
  const gates = buildGates(elements);
  if (gates.length < 1000) throw new Error(`Only ${gates.length} gates: the query went wrong`);
  await mkdir(refDir, { recursive: true });
  const json = JSON.stringify(gates);
  await writeFile(resolve(refDir, "gates.json"), `${json}\n`, "utf8");
  console.log(
    `Wrote gates.json (${Buffer.byteLength(json, "utf8")} bytes, ${gates.length} of ${elements.length} nodes)`,
  );
}

await main();
