/*
 * Pure transforms from OurAirports rows (runways.csv, navaids.csv, airports.csv as parsed by
 * csv.mjs) to the two compact files the map reads at close zoom. No I/O here, so
 * apps/web/test/airport-detail-build.test.ts can run it on a small inline fixture.
 */

const NAVAID_TYPES = new Set(["VOR", "VOR-DME", "VORTAC", "NDB", "NDB-DME", "TACAN"]);
const FT_TO_M = 0.3048;

const round = (n, places) => {
  const k = 10 ** places;
  return Math.round(n * k) / k;
};

/** Initial great-circle bearing from A to B in degrees true, 0 to 359. */
function bearingDeg(lat1, lon1, lat2, lon2) {
  const rad = Math.PI / 180;
  const p1 = lat1 * rad;
  const p2 = lat2 * rad;
  const dl = (lon2 - lon1) * rad;
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return (((Math.atan2(y, x) / rad) % 360) + 360) % 360;
}

function num(text) {
  const t = String(text ?? "").trim();
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/** ident -> IATA for the airports we ship (airports.csv rows, restricted to `iataSet`). */
export function identToIata(airportRows, iataSet) {
  const map = new Map();
  for (const a of airportRows) {
    const iata = String(a.iata_code ?? "")
      .trim()
      .toUpperCase();
    const ident = String(a.ident ?? "").trim();
    if (ident && iataSet.has(iata)) map.set(ident, iata);
  }
  return map;
}

/**
 * `{ IATA: [[leIdent, leLat, leLon, leHdgTrue, heIdent, heLat, heLon, heHdgTrue, lengthM], ...] }`.
 * Skips closed runways, helipads (ident starts with H) and rows without both end coordinates. A
 * missing heading is computed from the two ends.
 */
export function buildRunways(runwayRows, airportRows, iataSet) {
  const iataOf = identToIata(airportRows, iataSet);
  const out = {};
  for (const r of runwayRows) {
    const iata = iataOf.get(String(r.airport_ident ?? "").trim());
    if (!iata) continue;
    if (String(r.closed ?? "").trim() === "1") continue;
    const leIdent = String(r.le_ident ?? "").trim();
    const heIdent = String(r.he_ident ?? "").trim();
    if (!leIdent || !heIdent) continue;
    if (/^H/i.test(leIdent) || /^H/i.test(heIdent)) continue;
    const leLat = num(r.le_latitude_deg);
    const leLon = num(r.le_longitude_deg);
    const heLat = num(r.he_latitude_deg);
    const heLon = num(r.he_longitude_deg);
    if (leLat == null || leLon == null || heLat == null || heLon == null) continue;
    const leHdg = num(r.le_heading_degT) ?? bearingDeg(leLat, leLon, heLat, heLon);
    const heHdg = num(r.he_heading_degT) ?? bearingDeg(heLat, heLon, leLat, leLon);
    const lengthFt = num(r.length_ft);
    let airportRunways = out[iata];
    if (airportRunways == null) {
      airportRunways = [];
      out[iata] = airportRunways;
    }
    airportRunways.push([
      leIdent,
      round(leLat, 5),
      round(leLon, 5),
      Math.round(leHdg) % 360,
      heIdent,
      round(heLat, 5),
      round(heLon, 5),
      Math.round(heHdg) % 360,
      lengthFt == null ? 0 : Math.round(lengthFt * FT_TO_M),
    ]);
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/**
 * `[[ident, type, lat, lon], ...]` for the VOR and NDB families and TACAN.
 */
export function buildNavaids(navaidRows) {
  const out = [];
  for (const n of navaidRows) {
    const type = String(n.type ?? "").trim();
    if (!NAVAID_TYPES.has(type)) continue;
    const ident = String(n.ident ?? "").trim();
    const lat = num(n.latitude_deg);
    const lon = num(n.longitude_deg);
    if (!ident || lat == null || lon == null) continue;
    out.push([ident, type, round(lat, 4), round(lon, 4)]);
  }
  out.sort((a, b) => a[2] - b[2] || a[3] - b[3] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return out;
}

/**
 * Gate points from an Overpass `node["aeroway"="gate"]` answer (`elements`): [ref, lat, lon] with
 * the position to 5 decimals (about a metre). Nodes with neither `ref` nor `name`, or without a
 * position, are skipped; the same name at the same spot is kept once. Data: OpenStreetMap
 * contributors (ODbL).
 */
export function buildGates(elements) {
  const seen = new Set();
  const out = [];
  for (const e of elements) {
    if (e?.type !== "node" || !Number.isFinite(e.lat) || !Number.isFinite(e.lon)) continue;
    const tags = e.tags ?? {};
    const ref = String(tags.ref ?? tags.name ?? "").trim();
    if (!ref) continue;
    const lat = round(e.lat, 5);
    const lon = round(e.lon, 5);
    const key = `${ref}|${lat}|${lon}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push([ref, lat, lon]);
  }
  return out;
}
