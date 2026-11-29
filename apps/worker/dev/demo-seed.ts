/**
 * The demo dataset: a fictional traveller (Ada, based at London Heathrow) with ~15 flights over
 * several years, two fictional friends (Bob, Cleo) with flights of their own, passports, a few
 * alerts and recorded flown paths.
 * The airline codes and flight numbers are public real-world examples; the people, dates, times,
 * seats, registrations, ICAO hex codes and positions are invented.
 * It doubles as the local-dev dataset (`pnpm demo:seed`, then log in as Ada with the dev entry's
 * /api/dev/login?name=Ada).
 *
 * `buildDemoSeed(now)` is pure and deterministic: the same `now` gives the same statements. The
 * past flights are fixed dates; the live and upcoming ones are placed relative to `now`.
 *
 * It imports the core helpers by path, not through `@jetward/core`, so the CLI (a plain Node run,
 * see scripts/demo-seed.ts) never loads the package's JSON data.
 */
import { bearingDeg, distanceKm, interpolate } from "../../../packages/core/src/geo.ts";
import { localDate, zonedToUtc } from "../../../packages/core/src/time.ts";
import { encodeTrack, type TrackFix } from "../../../packages/core/src/track.ts";
import type { LatLon } from "../../../packages/core/src/types.ts";

export type SqlValue = string | number | null;

export interface SeedStatement {
  /** Table the statement writes to (DELETEs name it too). */
  table: string;
  sql: string;
  params: SqlValue[];
}

/** The time the committed tests build the demo around: 2026-11-29 12:00 UTC. */
export const DEMO_BASE_NOW = 1_795_953_600;

/** Every id the seed creates starts with this, so a re-run can remove exactly its own rows. */
export const DEMO_PREFIX = "demo-";

export const DEMO_USERS = {
  ada: `${DEMO_PREFIX}ada`,
  bob: `${DEMO_PREFIX}bob`,
  cleo: `${DEMO_PREFIX}cleo`,
} as const;

interface Airport {
  iata: string;
  icao: string;
  tz: string;
  lat: number;
  lon: number;
}

const AIRPORTS = {
  AMS: { iata: "AMS", icao: "EHAM", tz: "Europe/Amsterdam", lat: 52.3086, lon: 4.7639 },
  LHR: { iata: "LHR", icao: "EGLL", tz: "Europe/London", lat: 51.4707, lon: -0.4599 },
  DUB: { iata: "DUB", icao: "EIDW", tz: "Europe/Dublin", lat: 53.4213, lon: -6.2701 },
  MAN: { iata: "MAN", icao: "EGCC", tz: "Europe/London", lat: 53.3537, lon: -2.275 },
  BCN: { iata: "BCN", icao: "LEBL", tz: "Europe/Madrid", lat: 41.2971, lon: 2.0785 },
  LIS: { iata: "LIS", icao: "LPPT", tz: "Europe/Lisbon", lat: 38.7813, lon: -9.1359 },
  JFK: { iata: "JFK", icao: "KJFK", tz: "America/New_York", lat: 40.6394, lon: -73.7793 },
  DXB: { iata: "DXB", icao: "OMDB", tz: "Asia/Dubai", lat: 25.2498, lon: 55.371 },
  BKK: { iata: "BKK", icao: "VTBS", tz: "Asia/Bangkok", lat: 13.6811, lon: 100.747 },
  HKG: { iata: "HKG", icao: "VHHH", tz: "Asia/Hong_Kong", lat: 22.3118, lon: 113.9149 },
  NRT: { iata: "NRT", icao: "RJAA", tz: "Asia/Tokyo", lat: 35.7686, lon: 140.3887 },
  CPH: { iata: "CPH", icao: "EKCH", tz: "Europe/Copenhagen", lat: 55.618, lon: 12.6508 },
  SIN: { iata: "SIN", icao: "WSSS", tz: "Asia/Singapore", lat: 1.3644, lon: 103.9915 },
  FRA: { iata: "FRA", icao: "EDDF", tz: "Europe/Berlin", lat: 50.0379, lon: 8.5622 },
  MUC: { iata: "MUC", icao: "EDDM", tz: "Europe/Berlin", lat: 48.3538, lon: 11.7861 },
  SYD: { iata: "SYD", icao: "YSSY", tz: "Australia/Sydney", lat: -33.9399, lon: 151.1753 },
} satisfies Record<string, Airport>;

type AirportCode = keyof typeof AIRPORTS;

const CARRIERS = {
  BA: "BAW",
  EI: "EIN",
  VY: "VLG",
  TP: "TAP",
  EK: "UAE",
  CX: "CPA",
  SK: "SAS",
  LH: "DLH",
  QF: "QFA",
  SQ: "SIA",
} as const;

type Carrier = keyof typeof CARRIERS;

interface PastFlight {
  origin: AirportCode;
  dest: AirportCode;
  date: string;
  time: string;
  /** Scheduled minutes from take-off to touchdown. */
  minutes: number;
  carrier: Carrier;
  number: string;
  aircraft: string;
  tail: string;
  /** Minutes late at every stage (0 = on time). */
  delay: number;
  cancelled?: boolean;
  seat?: string;
  cabin?: string;
  notes?: string;
}

/** Ada's finished flights: fixed dates, so the Passport has years to show. */
const ADA_PAST: readonly PastFlight[] = [
  {
    origin: "LHR",
    dest: "DUB",
    date: "2022-03-14",
    time: "08:10",
    minutes: 80,
    carrier: "BA",
    number: "838",
    aircraft: "A320",
    tail: "XX-D01",
    delay: 0,
    seat: "14A",
    cabin: "economy",
  },
  {
    origin: "DUB",
    dest: "LHR",
    date: "2022-03-21",
    time: "18:05",
    minutes: 80,
    carrier: "EI",
    number: "154",
    aircraft: "A320",
    tail: "XX-D02",
    delay: 25,
  },
  {
    origin: "LHR",
    dest: "BCN",
    date: "2022-07-09",
    time: "09:15",
    minutes: 130,
    carrier: "BA",
    number: "478",
    aircraft: "A320",
    tail: "XX-D03",
    delay: 0,
    notes: "Window seat, left side",
  },
  {
    origin: "BCN",
    dest: "LHR",
    date: "2022-07-23",
    time: "16:40",
    minutes: 140,
    carrier: "VY",
    number: "6602",
    aircraft: "A320",
    tail: "XX-D01",
    delay: 40,
  },
  {
    origin: "LHR",
    dest: "JFK",
    date: "2023-02-11",
    time: "10:30",
    minutes: 480,
    carrier: "BA",
    number: "173",
    aircraft: "B77W",
    tail: "XX-D04",
    delay: 15,
    seat: "32K",
    cabin: "economy",
  },
  {
    origin: "JFK",
    dest: "LHR",
    date: "2023-02-19",
    time: "21:45",
    minutes: 415,
    carrier: "BA",
    number: "174",
    aircraft: "B77W",
    tail: "XX-D04",
    delay: 0,
  },
  {
    origin: "LHR",
    dest: "LIS",
    date: "2023-09-02",
    time: "11:30",
    minutes: 170,
    carrier: "TP",
    number: "1355",
    aircraft: "A320",
    tail: "XX-D05",
    delay: 55,
  },
  {
    origin: "LHR",
    dest: "DXB",
    date: "2024-01-06",
    time: "21:50",
    minutes: 420,
    carrier: "EK",
    number: "8",
    aircraft: "A388",
    tail: "XX-D06",
    delay: 0,
    cabin: "business",
  },
  {
    origin: "DXB",
    dest: "BKK",
    date: "2024-01-14",
    time: "03:05",
    minutes: 380,
    carrier: "EK",
    number: "372",
    aircraft: "B77W",
    tail: "XX-D07",
    delay: 30,
  },
  {
    origin: "BKK",
    dest: "HKG",
    date: "2024-06-22",
    time: "13:00",
    minutes: 180,
    carrier: "CX",
    number: "706",
    aircraft: "A333",
    tail: "XX-D08",
    delay: 0,
  },
  {
    origin: "HKG",
    dest: "NRT",
    date: "2025-04-05",
    time: "08:00",
    minutes: 255,
    carrier: "CX",
    number: "524",
    aircraft: "A359",
    tail: "XX-D08",
    delay: 20,
    seat: "41A",
  },
  {
    origin: "LHR",
    dest: "CPH",
    date: "2025-10-03",
    time: "07:25",
    minutes: 115,
    carrier: "SK",
    number: "502",
    aircraft: "A320",
    tail: "XX-D09",
    delay: 0,
    cancelled: true,
  },
  {
    origin: "CPH",
    dest: "LHR",
    date: "2026-08-29",
    time: "14:10",
    minutes: 120,
    carrier: "BA",
    number: "815",
    aircraft: "A320",
    tail: "XX-D01",
    delay: 10,
  },
];

/** Where a recorded path goes. */
interface PathSpec {
  via: [number, number][];
}

// London to Singapore the way the airways run it: over Germany and the Balkans, Turkey, Iran,
// Pakistan and India, then out over the Bay of Bengal (a bent line, not the polar great circle).
const LHR_SIN_VIA: PathSpec = {
  via: [
    [49.8, 8.5],
    [45.5, 22.0],
    [40.5, 36.0],
    [34.5, 50.0],
    [27.5, 64.0],
    [18.5, 80.0],
    [8.5, 95.0],
  ],
};
const FRA_JFK_VIA: PathSpec = {
  via: [
    [54.5, -4.0],
    [58.0, -25.0],
    [56.5, -48.0],
    [50.0, -62.0],
  ],
};

/** Point at fraction f along a polyline of great-circle legs (by distance). */
function along(pts: LatLon[], f: number): LatLon {
  const legs = pts.slice(1).map((p, i) => distanceKm(pts[i] as LatLon, p));
  const total = legs.reduce((a, b) => a + b, 0);
  let d = Math.max(0, Math.min(1, f)) * total;
  for (let i = 0; i < legs.length; i++) {
    const L = legs[i] as number;
    if (d <= L || i === legs.length - 1) {
      return interpolate(pts[i] as LatLon, pts[i + 1] as LatLon, L ? d / L : 0);
    }
    d -= L;
  }
  return pts[pts.length - 1] as LatLon;
}

function altAt(f: number, mins: number): number {
  const climb = Math.min(1, (f * mins) / 25);
  const descent = Math.min(1, ((1 - f) * mins) / 30);
  return Math.round(Math.min(climb, descent) * 37000 + 1000);
}

/** One `INSERT` for a row object. Keys are column names; the order is the object's. */
function insert(table: string, row: Record<string, SqlValue>): SeedStatement {
  const cols = Object.keys(row);
  return {
    table,
    sql: `INSERT INTO ${table} (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`,
    params: cols.map((c) => row[c] as SqlValue),
  };
}

const del = (table: string, where: string): SeedStatement => ({
  table,
  sql: `DELETE FROM ${table} WHERE ${where}`,
  params: [],
});

/** The shared `flight` row plus the pieces every flight needs. */
interface FlightRow {
  id: string;
  carrier: Carrier;
  number: string;
  origin: AirportCode;
  dest: AirportCode;
  date: string;
  status: string;
  gateDep: number;
  gateDepAct: number | null;
  rwyDep: number;
  rwyDepAct: number | null;
  rwyArr: number;
  rwyArrAct: number | null;
  gateArr: number;
  gateArrAct: number | null;
  aircraft: string;
  tail: string;
  icao24?: string | null;
  depTerminal?: string | null;
  depGate?: string | null;
  arrTerminal?: string | null;
  arrGate?: string | null;
  adsb?: object | null;
  now: number;
}

function flightStatement(f: FlightRow): SeedStatement {
  const o = AIRPORTS[f.origin];
  const d = AIRPORTS[f.dest];
  return insert("flight", {
    id: f.id,
    canonical_key: f.id,
    operating_carrier: f.carrier,
    flight_number: f.number,
    airline_icao: CARRIERS[f.carrier],
    dep_date: f.date,
    origin_iata: o.iata,
    dest_iata: d.iata,
    origin_tz: o.tz,
    dest_tz: d.tz,
    status: f.status,
    dep_gate_first: f.gateDep,
    dep_gate_sched: f.gateDep,
    dep_gate_act: f.gateDepAct,
    arr_gate_first: f.gateArr,
    arr_gate_sched: f.gateArr,
    arr_gate_act: f.gateArrAct,
    dep_rwy_sched: f.rwyDep,
    dep_rwy_act: f.rwyDepAct,
    arr_rwy_sched: f.rwyArr,
    arr_rwy_act: f.rwyArrAct,
    dep_terminal: f.depTerminal ?? null,
    dep_gate: f.depGate ?? null,
    arr_terminal: f.arrTerminal ?? null,
    arr_gate: f.arrGate ?? null,
    aircraft_type: f.aircraft,
    tail: f.tail,
    icao24: f.icao24 ?? null,
    origin_lat: o.lat,
    origin_lon: o.lon,
    dest_lat: d.lat,
    dest_lon: d.lon,
    distance_km: Math.round(distanceKm(o, d)),
    adsb_json: f.adsb ? JSON.stringify(f.adsb) : null,
    rev: 1,
    created_at: f.now,
    updated_at: f.now,
  });
}

const link = (
  id: string,
  userId: string,
  role: "traveller" | "follower",
  now: number,
  extra: Record<string, SqlValue> = {},
): SeedStatement =>
  insert("user_flight", {
    id: `${id}-${userId.slice(DEMO_PREFIX.length)}`,
    user_id: userId,
    flight_id: id,
    role,
    ...extra,
    created_at: now,
    updated_at: now,
  });

/** A finished (or cancelled) flight at a fixed local date and time. */
function pastFlight(id: string, p: PastFlight, now: number): FlightRow {
  const o = AIRPORTS[p.origin];
  const delay = p.delay * 60;
  const gateDep = zonedToUtc(p.date, p.time, o.tz);
  const rwyDep = gateDep + 15 * 60;
  const gateArr = rwyDep + p.minutes * 60;
  const rwyArr = gateArr - 15 * 60;
  const done = !p.cancelled;
  return {
    id,
    carrier: p.carrier,
    number: p.number,
    origin: p.origin,
    dest: p.dest,
    date: p.date,
    status: p.cancelled ? "cancelled" : "landed",
    gateDep,
    gateDepAct: done ? gateDep + delay : null,
    rwyDep,
    rwyDepAct: done ? rwyDep + delay : null,
    rwyArr,
    rwyArrAct: done ? rwyArr + delay : null,
    gateArr,
    gateArrAct: done ? gateArr + delay : null,
    aircraft: p.aircraft,
    tail: p.tail,
    now,
  };
}

interface LiveSpec {
  id: string;
  carrier: Carrier;
  number: string;
  origin: AirportCode;
  dest: AirportCode;
  minutes: number;
  /** Minutes since take-off. */
  airborneFor: number;
  aircraft: string;
  tail: string;
  icao24: string;
  path: PathSpec;
}

/** An airborne flight with a recorded path whose last fix is one minute old. */
function liveFlight(s: LiveSpec, now: number): { row: FlightRow; track: SeedStatement } {
  const o = AIRPORTS[s.origin];
  const d = AIRPORTS[s.dest];
  const takeoff = now - s.airborneFor * 60;
  const landing = takeoff + (s.minutes - 20) * 60;
  const gateDep = takeoff - 12 * 60;
  const gateArr = landing + 8 * 60;
  const route: LatLon[] = [o, ...s.path.via.map(([lat, lon]) => ({ lat, lon })), d];
  const lastAt = now - 60;
  const fixes: TrackFix[] = [];
  for (let t = takeoff + 60; t <= lastAt; t += 300) {
    const f = (t - takeoff) / (landing - takeoff);
    fixes.push({ at: t, ...along(route, f), altFt: altAt(f, s.minutes) });
  }
  const last = fixes[fixes.length - 1] as TrackFix;
  const ahead = along(route, Math.min(1, (last.at + 60 - takeoff) / (landing - takeoff)));
  const adsb = {
    takeoffAt: takeoff,
    lastFix: {
      lat: last.lat,
      lon: last.lon,
      at: last.at,
      gsKt: 470,
      trackDeg: Math.round(bearingDeg(last, ahead)),
      altFt: last.altFt,
      onGround: false,
    },
    lastCheckAt: last.at,
  };
  const enc = encodeTrack(fixes, "adsb");
  return {
    row: {
      id: s.id,
      carrier: s.carrier,
      number: s.number,
      origin: s.origin,
      dest: s.dest,
      date: localDate(gateDep, o.tz),
      status: "departed",
      gateDep,
      gateDepAct: gateDep + 4 * 60,
      rwyDep: takeoff - 60,
      rwyDepAct: takeoff,
      rwyArr: landing,
      rwyArrAct: null,
      gateArr,
      gateArrAct: null,
      aircraft: s.aircraft,
      tail: s.tail,
      icao24: s.icao24,
      depTerminal: "2",
      depGate: "D4",
      adsb,
      now,
    },
    track: insert("flight_track", {
      flight_id: s.id,
      t0: enc.t0,
      points: JSON.stringify(enc.pts),
      n: enc.pts.length,
      source: enc.src,
      updated_at: now,
    }),
  };
}

interface UpcomingSpec {
  id: string;
  carrier: Carrier;
  number: string;
  origin: AirportCode;
  dest: AirportCode;
  minutes: number;
  /** Hours from `now` until the scheduled gate departure. */
  inHours: number;
  aircraft: string;
  tail: string;
  depTerminal?: string;
  depGate?: string;
}

function upcomingFlight(s: UpcomingSpec, now: number): FlightRow {
  const o = AIRPORTS[s.origin];
  const gateDep = now + Math.round(s.inHours * 3600);
  const rwyDep = gateDep + 15 * 60;
  const gateArr = rwyDep + s.minutes * 60;
  return {
    id: s.id,
    carrier: s.carrier,
    number: s.number,
    origin: s.origin,
    dest: s.dest,
    date: localDate(gateDep, o.tz),
    status: "scheduled",
    gateDep,
    gateDepAct: null,
    rwyDep,
    rwyDepAct: null,
    rwyArr: gateArr - 15 * 60,
    rwyArrAct: null,
    gateArr,
    gateArrAct: null,
    aircraft: s.aircraft,
    tail: s.tail,
    depTerminal: s.depTerminal ?? null,
    depGate: s.depGate ?? null,
    now,
  };
}

/**
 * The whole demo as an ordered list of statements: first the removal of any earlier demo rows,
 * then users, passports, friend links, flights, user links, recorded paths and a few alerts.
 */
export function buildDemoSeed(now: number): SeedStatement[] {
  const s: SeedStatement[] = [
    // Earlier demo rows go first, so the seed can be run again. Alerts have no foreign key to
    // the flight, so they are removed by id; the rest cascades from the flight or the user.
    del("flight_event", `flight_id LIKE '${DEMO_PREFIX}%'`),
    del("flight", `id LIKE '${DEMO_PREFIX}%'`),
    del("user", `id LIKE '${DEMO_PREFIX}%'`),
  ];

  // ---- People -------------------------------------------------------------------------------
  const people = [
    {
      id: DEMO_USERS.ada,
      name: "Ada",
      role: "owner",
      tz: "Europe/London",
      settings: { homeAirport: "LHR" },
    },
    { id: DEMO_USERS.bob, name: "Bob", role: "member", tz: "Europe/Berlin", settings: {} },
    { id: DEMO_USERS.cleo, name: "Cleo", role: "member", tz: "Australia/Sydney", settings: {} },
  ] as const;
  for (const p of people) {
    s.push(
      insert("user", {
        id: p.id,
        first_name: p.name,
        role: p.role,
        home_tz: p.tz,
        settings_json: JSON.stringify(p.settings),
        email: `${p.name.toLowerCase()}@example.com`,
        created_at: now - 900 * 86400,
        last_seen_at: now - 3600,
      }),
    );
  }
  // Passports: country codes only, up to three each (a stub for the visa and Passport views).
  const passports: [string, string[]][] = [
    [DEMO_USERS.ada, ["US", "DE"]],
    [DEMO_USERS.bob, ["CA"]],
    [DEMO_USERS.cleo, ["AU"]],
  ];
  for (const [userId, countries] of passports) {
    for (const [position, country] of countries.entries()) {
      s.push(insert("user_passport", { user_id: userId, country, position, created_at: now }));
    }
  }
  // Friends, both ways: each person lets the others see their flights.
  const friendLinks: [string, string, string][] = [
    [DEMO_USERS.ada, DEMO_USERS.bob, "basics"],
    [DEMO_USERS.bob, DEMO_USERS.ada, "landed"],
    [DEMO_USERS.ada, DEMO_USERS.cleo, "landed"],
    [DEMO_USERS.cleo, DEMO_USERS.ada, "everything"],
  ];
  for (const [userId, friendId, level] of friendLinks) {
    s.push(
      insert("friend", {
        user_id: userId,
        friend_user_id: friendId,
        can_see: 1,
        alert_level: level,
        created_at: now - 400 * 86400,
      }),
    );
  }

  // ---- Ada's flights --------------------------------------------------------------------------
  const flights: {
    row: FlightRow;
    userId: string;
    role: "traveller" | "follower";
    extra?: Record<string, SqlValue>;
  }[] = [];
  const tracks: SeedStatement[] = [];
  ADA_PAST.forEach((p, i) => {
    const id = `${DEMO_PREFIX}f${String(i + 1).padStart(2, "0")}`;
    flights.push({
      row: pastFlight(id, p, now),
      userId: DEMO_USERS.ada,
      role: "traveller",
      extra: {
        seat: p.seat ?? null,
        cabin: p.cabin ?? null,
        notes: p.notes ?? null,
      },
    });
  });
  const adaLive = liveFlight(
    {
      id: `${DEMO_PREFIX}f14`,
      carrier: "SQ",
      number: "317",
      origin: "LHR",
      dest: "SIN",
      minutes: 780,
      airborneFor: 95,
      aircraft: "A359",
      tail: "XX-D10",
      icao24: "0000b1",
      path: LHR_SIN_VIA,
    },
    now,
  );
  flights.push({
    row: adaLive.row,
    userId: DEMO_USERS.ada,
    role: "traveller",
    extra: { seat: "22C", cabin: "economy" },
  });
  tracks.push(adaLive.track);
  flights.push({
    row: upcomingFlight(
      {
        id: `${DEMO_PREFIX}f15`,
        carrier: "BA",
        number: "1388",
        origin: "LHR",
        dest: "MAN",
        minutes: 70,
        inHours: 20,
        aircraft: "A320",
        tail: "XX-D02",
        depTerminal: "5",
        depGate: "B32",
      },
      now,
    ),
    userId: DEMO_USERS.ada,
    role: "traveller",
    extra: { seat: "9F", cabin: "economy", pnr: "DEMO42" },
  });

  // ---- The friends' flights -------------------------------------------------------------------
  const bobLive = liveFlight(
    {
      id: `${DEMO_PREFIX}b02`,
      carrier: "LH",
      number: "400",
      origin: "FRA",
      dest: "JFK",
      minutes: 530,
      airborneFor: 130,
      aircraft: "A346",
      tail: "XX-D11",
      icao24: "0000b2",
      path: FRA_JFK_VIA,
    },
    now,
  );
  flights.push({
    row: pastFlight(
      `${DEMO_PREFIX}b01`,
      {
        origin: "FRA",
        dest: "LHR",
        date: "2026-10-12",
        time: "09:40",
        minutes: 95,
        carrier: "LH",
        number: "902",
        aircraft: "A320",
        tail: "XX-D12",
        delay: 5,
      },
      now,
    ),
    userId: DEMO_USERS.bob,
    role: "traveller",
  });
  flights.push({ row: bobLive.row, userId: DEMO_USERS.bob, role: "traveller" });
  tracks.push(bobLive.track);
  // Ada follows Bob's flight in the air: a follower row, not her own trip.
  flights.push({ row: bobLive.row, userId: DEMO_USERS.ada, role: "follower" });
  flights.push({
    row: upcomingFlight(
      {
        id: `${DEMO_PREFIX}b03`,
        carrier: "LH",
        number: "2288",
        origin: "MUC",
        dest: "AMS",
        minutes: 95,
        inHours: 52,
        aircraft: "A320",
        tail: "XX-D12",
      },
      now,
    ),
    userId: DEMO_USERS.bob,
    role: "traveller",
  });
  flights.push({
    row: pastFlight(
      `${DEMO_PREFIX}c01`,
      {
        origin: "SYD",
        dest: "SIN",
        date: "2026-11-02",
        time: "10:15",
        minutes: 485,
        carrier: "QF",
        number: "81",
        aircraft: "A388",
        tail: "XX-D13",
        delay: 0,
      },
      now,
    ),
    userId: DEMO_USERS.cleo,
    role: "traveller",
  });
  flights.push({
    row: upcomingFlight(
      {
        id: `${DEMO_PREFIX}c02`,
        carrier: "SQ",
        number: "322",
        origin: "SIN",
        dest: "LHR",
        minutes: 770,
        inHours: 74,
        aircraft: "A388",
        tail: "XX-D14",
      },
      now,
    ),
    userId: DEMO_USERS.cleo,
    role: "traveller",
  });

  // Flight rows first (a followed flight is written once), then the links, then the paths.
  const seen = new Set<string>();
  for (const f of flights) {
    if (seen.has(f.row.id)) continue;
    seen.add(f.row.id);
    s.push(flightStatement(f.row));
  }
  for (const f of flights) s.push(link(f.row.id, f.userId, f.role, now, f.extra ?? {}));
  s.push(...tracks);

  // ---- A few alerts for Ada -------------------------------------------------------------------
  const last = flights.find((f) => f.row.id === `${DEMO_PREFIX}f13`)?.row;
  if (last) {
    const label = "BA 815 CPH–LHR 2026-08-29";
    const alerts: [string, string, number][] = [
      ["delay", "BA 815: 10 min late", last.gateDep - 3600],
      ["gate", "BA 815: gate B7", last.gateDep - 1800],
      ["landed", "BA 815: landed", last.rwyArrAct ?? last.rwyArr],
    ];
    for (const [kind, summary, at] of alerts) {
      s.push(
        insert("flight_event", {
          flight_id: last.id,
          flight_label: label,
          user_id: DEMO_USERS.ada,
          kind,
          summary,
          pushed_at: at,
          push_status: "sent",
          created_at: at,
        }),
      );
    }
  }
  return s;
}

/** One SQL literal for a bound value. */
export function sqlLiteral(v: SqlValue): string {
  if (v === null) return "NULL";
  if (typeof v === "number") {
    if (!Number.isFinite(v)) throw new RangeError("Cannot write a non-finite number to SQL.");
    return String(v);
  }
  return `'${v.replaceAll("'", "''")}'`;
}

/** The statements as one SQL script with the values written in (for `wrangler d1 execute --file`). */
export function renderSql(statements: readonly SeedStatement[]): string {
  return `${statements
    .map((st) => {
      let i = 0;
      return `${st.sql.replace(/\?/g, () => sqlLiteral(st.params[i++] as SqlValue))};`;
    })
    .join("\n")}\n`;
}
