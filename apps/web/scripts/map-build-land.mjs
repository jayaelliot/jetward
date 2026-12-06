// Builds apps/web/public/map/land-110m.json (offline world map) from Natural Earth 110m land.
// Natural Earth is public domain: https://www.naturalearthdata.com/about/terms-of-use/
//
// Usage: node apps/web/scripts/map-build-land.mjs <ne_110m_land.geojson> [out.json]
// Source (download it yourself into a fresh directory, never run anything from it):
//   https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_110m_land.geojson
// The script only parses JSON: it drops properties/bbox/crs and rounds coordinates to 2 decimals
// (about 1 km), which is far finer than the 110m data's own accuracy, and removes repeated points.
// It leaves Antarctica out of that file: every polygon that lies wholly south of the Antarctic
// Treaty line, 60 S. The flat maps and the Passport route map then show sea there. Those polygons go
// to a second file beside it, land-aq-110m.json, which only the globes draw (the outline globe).
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const [
  input,
  output = fileURLToPath(new URL("../public/map/land-110m.json", import.meta.url)),
  antarcticaOutput = output.replace(/land-110m\.json$/, "land-aq-110m.json"),
] = process.argv.slice(2);
if (!input) {
  console.error(
    "usage: map-build-land.mjs <ne_110m_land.geojson> [out.json [antarctica-out.json]]",
  );
  process.exit(1);
}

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

/** The Antarctic Treaty line: land wholly south of it is Antarctica. Tierra del Fuego stays. */
const TREATY_LAT = -60;
const isAntarctic = (rings) => rings.every((r) => r.every(([, lat]) => lat <= TREATY_LAT));

const src = JSON.parse(readFileSync(input, "utf8"));
const features = [];
const antarctic = [];
for (const f of src.features) {
  const g = f.geometry;
  const polys =
    g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
  const all = polys.map((rings) => rings.map(ring).filter(Boolean)).filter((r) => r.length > 0);
  const kept = all.filter((rings) => !isAntarctic(rings));
  const south = all.filter(isAntarctic);
  if (south.length > 0) {
    antarctic.push({
      type: "Feature",
      properties: {},
      geometry: { type: "MultiPolygon", coordinates: south },
    });
  }
  if (kept.length === 0) continue;
  features.push({
    type: "Feature",
    properties: {},
    geometry: { type: "MultiPolygon", coordinates: kept },
  });
}
const json = JSON.stringify({ type: "FeatureCollection", features });
writeFileSync(output, json);
console.log(`${features.length} features, ${(json.length / 1024).toFixed(1)} kB -> ${output}`);
const aq = JSON.stringify({ type: "FeatureCollection", features: antarctic });
writeFileSync(antarcticaOutput, aq);
console.log(
  `${antarctic.length} features, ${(aq.length / 1024).toFixed(1)} kB -> ${antarcticaOutput}`,
);
