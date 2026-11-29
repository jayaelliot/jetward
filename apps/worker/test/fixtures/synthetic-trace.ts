/**
 * A SYNTHETIC adsb.lol / readsb `trace_full` file for an invented flight, "XX 100" (tail N000XX,
 * ICAO hex 0000a1). Nothing in it comes from a real aircraft: the positions are great-circle
 * interpolations between two airports with an invented speed and altitude profile, and the noise
 * comes from a seeded generator, so the output is identical on every run.
 *
 * The file is built to have the properties the trace tests rely on:
 * - an inbound leg that lands at the origin hours before the flight (its points lie before the
 *   takeoff window, with ground points at the origin);
 * - a ground roll and a climb (ground points are dropped, the first airborne point comes within
 *   a minute of takeoff), then about 2 h of cruise at roughly 30 s spacing, a few stale-flagged
 *   points, and no new-leg flag after takeoff;
 * - a flight that goes dark 300 km short of the destination (no receiver there): no landing is
 *   ever recorded;
 * - the aircraft's return leg, which starts 145 min after the last point, 520 km from the
 *   destination and is NOT flagged as a new leg (readsb does not always flag one), so only the
 *   path itself can tell it apart.
 *
 * `pnpm --filter @jetward/worker fixtures:trace` rewrites `synthetic-trace-xx100.json` from this
 * module; a test checks that the committed file is still what this code produces.
 */

export interface LatLon {
  lat: number;
  lon: number;
}

const ORIGIN: LatLon = { lat: 2.7456, lon: 101.7099 };
const DEST: LatLon = { lat: -8.748169, lon: 115.167 };
/** Where the inbound leg starts (about 1,200 km before the origin). */
const INBOUND_FROM: LatLon = { lat: 13.69, lon: 100.75 };

export const SYNTH = {
  flight: "XX 100",
  icao: "0000a1",
  registration: "N000XX",
  aircraftType: "A333",
  origin: ORIGIN,
  dest: DEST,
  /** 2027-01-20T09:10:00Z. */
  takeoff: 1_800_436_200,
  /** Scheduled off-block 08:40Z, 3 h 25 min block time. */
  schedDep: 1_800_434_400,
  blockSec: 12_300,
  /** The flight goes dark this far from the destination. */
  darkKm: 300,
  /** The return leg's first point comes this long after the last point of the flight. */
  returnAfterSec: 145 * 60,
} as const;

export interface SyntheticMeta {
  /** The last point of the flight (it goes dark after it). */
  lastFix: {
    at: number;
    lat: number;
    lon: number;
    gsKt: number;
    trackDeg: number;
    altFt: number;
  };
  /** Epoch seconds of the first return-leg point. */
  returnStart: number;
  /** Epoch seconds of the inbound leg's touchdown at the origin. */
  inboundTouchdown: number;
  /** Scheduled arrival (off-block + block time). */
  schedArr: number;
}

type Row = [
  number,
  number,
  number,
  number | "ground",
  number,
  number,
  number,
  number,
  null,
  string,
  number | null,
  null,
  null,
  null,
];

const RAD = Math.PI / 180;

/** Small deterministic PRNG (mulberry32). */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function distKm(a: LatLon, b: LatLon): number {
  const dLat = (b.lat - a.lat) * RAD;
  const dLon = (b.lon - a.lon) * RAD;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

function bearing(a: LatLon, b: LatLon): number {
  const y = Math.sin((b.lon - a.lon) * RAD) * Math.cos(b.lat * RAD);
  const x =
    Math.cos(a.lat * RAD) * Math.sin(b.lat * RAD) -
    Math.sin(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.cos((b.lon - a.lon) * RAD);
  return (Math.atan2(y, x) / RAD + 360) % 360;
}

/** The point a fraction `f` of the way along the great circle a to b. */
function along(a: LatLon, b: LatLon, f: number): LatLon {
  const d = distKm(a, b) / 6371;
  if (d === 0) return a;
  const A = Math.sin((1 - f) * d) / Math.sin(d);
  const B = Math.sin(f * d) / Math.sin(d);
  const x =
    A * Math.cos(a.lat * RAD) * Math.cos(a.lon * RAD) +
    B * Math.cos(b.lat * RAD) * Math.cos(b.lon * RAD);
  const y =
    A * Math.cos(a.lat * RAD) * Math.sin(a.lon * RAD) +
    B * Math.cos(b.lat * RAD) * Math.sin(b.lon * RAD);
  const z = A * Math.sin(a.lat * RAD) + B * Math.sin(b.lat * RAD);
  return { lat: Math.atan2(z, Math.hypot(x, y)) / RAD, lon: Math.atan2(y, x) / RAD };
}

const r1 = (n: number) => Math.round(n * 10) / 10;
const r6 = (n: number) => Math.round(n * 1e6) / 1e6;

export function buildSyntheticTrace(): { body: Record<string, unknown>; meta: SyntheticMeta } {
  const rand = rng(100);
  const jitter = (lo: number, hi: number) => lo + rand() * (hi - lo);
  const rows: { t: number; row: Row }[] = [];
  const add = (
    t: number,
    p: LatLon,
    alt: number | "ground",
    gs: number,
    track: number,
    flags = 0,
    vrate = 0,
  ) => {
    const geom = alt === "ground" ? null : alt + 25;
    rows.push({
      t,
      row: [
        t,
        r6(p.lat),
        r6(p.lon),
        alt,
        r1(gs),
        r1(track),
        flags,
        vrate,
        null,
        "adsb_icao",
        geom,
        null,
        null,
        null,
      ],
    });
  };
  const stale = () => (rand() < 0.02 ? 1 : 0);
  const KT = 0.5144; // m/s per knot

  // 1. The inbound leg: cruise, descent, touchdown at the origin, a short taxi.
  const takeoff = SYNTH.takeoff;
  const touchdown = takeoff - 2 * 3600 - 35 * 60;
  const inStart = touchdown - 100 * 60;
  const inTrack = bearing(INBOUND_FROM, ORIGIN);
  for (let t = inStart; t < touchdown - 60; t += jitter(35, 55)) {
    const f = (t - inStart) / (touchdown - inStart);
    const left = touchdown - t;
    const alt = left > 1800 ? 36000 : Math.max(500, Math.round((36000 * left) / 1800 / 25) * 25);
    const gs = left > 1800 ? 440 + jitter(-4, 4) : 150 + ((440 - 150) * left) / 1800;
    add(
      t,
      along(INBOUND_FROM, ORIGIN, f),
      alt,
      gs,
      inTrack + jitter(-1, 1),
      stale(),
      left > 1800 ? 0 : -1200,
    );
  }
  add(touchdown, ORIGIN, "ground", 120, inTrack);
  for (let k = 1; k <= 18; k++) {
    add(
      touchdown + k * 20,
      { lat: ORIGIN.lat + jitter(-0.004, 0.004), lon: ORIGIN.lon + jitter(-0.004, 0.004) },
      "ground",
      jitter(5, 20),
      jitter(0, 360),
    );
  }

  // 2. The turnaround: transponder off, then taxi out (the first point starts the leg) and the
  //    takeoff roll. Ground points are dropped by the parser.
  const taxiStart = takeoff - 22 * 60;
  for (let t = taxiStart; t < takeoff - 60; t += 30) {
    add(
      t,
      { lat: ORIGIN.lat + jitter(-0.004, 0.004), lon: ORIGIN.lon + jitter(-0.004, 0.004) },
      "ground",
      jitter(4, 18),
      jitter(0, 360),
      t === taxiStart ? 2 : 0,
    );
  }
  add(takeoff - 40, ORIGIN, "ground", 60, 150);
  add(takeoff - 20, along(ORIGIN, DEST, 0.0004), "ground", 130, 150);

  // 3. The flight: climb for 20 min, cruise, and the last point 300 km short of the destination.
  const total = distKm(ORIGIN, DEST);
  const track = bearing(ORIGIN, DEST);
  let t = takeoff + 15;
  let travelled = 0.8; // km: the runway already behind
  let last: SyntheticMeta["lastFix"] | null = null;
  while (last === null) {
    const tau = t - takeoff;
    const climbing = tau < 1200;
    const alt = climbing ? Math.round((36000 * tau) / 1200 / 25) * 25 : tau < 4200 ? 36000 : 38000;
    const gs = climbing ? 160 + ((440 - 160) * tau) / 1200 : 440 + jitter(-4, 4);
    const p = along(ORIGIN, DEST, Math.min(1, travelled / total));
    const vr = climbing
      ? 1800 + Math.round(jitter(-100, 100))
      : tau > 4200 && tau < 4500
        ? 700
        : Math.round(jitter(-64, 64) / 64) * 64;
    const left = distKm(p, DEST);
    if (left <= SYNTH.darkKm) {
      last = {
        at: Math.round(t),
        lat: r6(p.lat),
        lon: r6(p.lon),
        gsKt: r1(gs),
        trackDeg: r1(bearing(p, DEST)),
        altFt: alt,
      };
      add(t, p, alt, gs, bearing(p, DEST), 0, vr);
      break;
    }
    add(t, p, alt, gs, bearing(p, DEST), stale(), vr);
    const dt = jitter(20, 36);
    travelled += (gs * KT * dt) / 1000;
    t += dt;
  }

  // 4. The hole, then the aircraft's return leg: airborne, 520 km from the destination, heading
  //    back to the origin. Not flagged as a new leg.
  const returnStart = Math.round(last.at + SYNTH.returnAfterSec);
  const startKm = 520;
  for (let k = 0, tt = returnStart; k < 70; k++, tt += jitter(30, 50)) {
    const km = startKm + k * 6;
    const p = along(DEST, ORIGIN, km / total);
    add(tt, p, 34000, 440 + jitter(-4, 4), bearing(DEST, ORIGIN), stale(), 0);
  }

  rows.sort((a, b) => a.t - b.t);
  const base = rows[0]?.t ?? takeoff;
  const trace = rows.map(({ t: at, row }) => [
    Math.round((at - base) * 100) / 100,
    ...row.slice(1),
  ]);
  const body = {
    icao: SYNTH.icao,
    r: SYNTH.registration,
    t: SYNTH.aircraftType,
    dbFlags: 0,
    desc: "SYNTHETIC AIRCRAFT",
    version: "synthetic",
    timestamp: base,
    trace,
  };
  return {
    body,
    meta: {
      lastFix: last,
      returnStart,
      inboundTouchdown: touchdown,
      schedArr: SYNTH.schedDep + SYNTH.blockSec,
    },
  };
}

/** The fixture file's text: header fields, then one trace point per line. */
export function serializeSyntheticTrace(body: Record<string, unknown>): string {
  const { trace, ...head } = body as { trace: unknown[] } & Record<string, unknown>;
  const lines = trace.map((p) => `    ${JSON.stringify(p)}`).join(",\n");
  const header = Object.entries(head)
    .map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)}`)
    .join(",\n");
  return `{\n${header},\n  "trace": [\n${lines}\n  ]\n}\n`;
}
