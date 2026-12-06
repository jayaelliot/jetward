// Builds apps/web/public/map/countries-110m.json (world map) from Natural Earth 110m admin-0
// countries. Natural Earth is public domain: https://www.naturalearthdata.com/about/terms-of-use/
// Run by hand: `pnpm ref:shapes` (after `pnpm ref:visa`, which it reads to compute `noShape`).
//
// Output: GeoJSON FeatureCollection, each feature has properties { id: ISO2 } and coordinates
// rounded to 2 decimals (about 1 km). Top-level `noShape` lists the visa-matrix countries that
// have no polygon at 110m (small island states and city states): the list screen still covers them.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SOURCE_URL =
  "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_110m_admin_0_countries.geojson";
const here = dirname(fileURLToPath(import.meta.url));
const outputPath = resolve(here, "../../apps/web/public/map/countries-110m.json");
const matrixPath = resolve(here, "../../apps/web/public/ref/visa-matrix.json");

// ISO_A2 is -99 for France, Norway and Kosovo (and others); ISO_A2_EH fixes France and Norway.
// Kosovo has no ISO code; the visa matrix uses XK. Northern Cyprus and Somaliland are not
// countries in the matrix, so their polygons are dropped.
const ADM0_OVERRIDES = { KOS: "XK" };
const DROP_ADM0 = new Set(["CYN", "SOL"]);

const round = (n) => Math.round(n * 100) / 100;

function ring(coords) {
  const out = [];
  for (const [lon, lat] of coords) {
    const p = [round(lon), round(lat)];
    const last = out[out.length - 1];
    if (!last || last[0] !== p[0] || last[1] !== p[1]) out.push(p);
  }
  return out.length >= 4 ? out : null;
}

function idFor(properties) {
  const adm0 = properties.ADM0_A3;
  if (DROP_ADM0.has(adm0)) return null;
  const id = ADM0_OVERRIDES[adm0] ?? properties.ISO_A2_EH;
  if (!/^[A-Z]{2}$/.test(id ?? "")) {
    throw new Error(`No ISO2 for ${properties.NAME} (${adm0}): add it to ADM0_OVERRIDES`);
  }
  return id;
}

async function main() {
  const response = await fetch(SOURCE_URL);
  if (!response.ok) throw new Error(`Download failed (${response.status}): ${SOURCE_URL}`);
  const src = await response.json();
  if (src.type !== "FeatureCollection" || !Array.isArray(src.features)) {
    throw new Error("Natural Earth file is not a FeatureCollection");
  }

  const features = [];
  const seen = new Set();
  for (const f of src.features) {
    const id = idFor(f.properties);
    if (!id) continue;
    if (seen.has(id)) throw new Error(`Two shapes for ${id}`);
    const g = f.geometry;
    const polys =
      g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
    const kept = polys
      .map((rings) => rings.map(ring).filter(Boolean))
      .filter((rings) => rings.length > 0);
    if (kept.length === 0) continue;
    seen.add(id);
    features.push({
      type: "Feature",
      properties: { id },
      geometry:
        kept.length === 1
          ? { type: "Polygon", coordinates: kept[0] }
          : { type: "MultiPolygon", coordinates: kept },
    });
  }
  features.sort((a, b) => (a.properties.id < b.properties.id ? -1 : 1));

  const matrix = JSON.parse(await readFile(matrixPath, "utf8"));
  const noShape = matrix.countries.filter((code) => !seen.has(code)).sort();
  const extra = [...seen].filter((code) => !matrix.countries.includes(code)).sort();

  const json = JSON.stringify({ type: "FeatureCollection", noShape, features });
  const size = Buffer.byteLength(json, "utf8");
  if (size > 400_000) throw new Error(`Country shapes exceed 400 kB (${size} bytes)`);
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${json}\n`, "utf8");
  console.log(`Wrote ${features.length} shapes (${size} bytes).`);
  console.log(`No shape for ${noShape.length} matrix countries: ${noShape.join(" ")}`);
  if (extra.length) console.log(`Shapes not in the matrix: ${extra.join(" ")}`);
}

await main();
