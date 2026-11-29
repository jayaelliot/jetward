import { useEffect, useState } from "preact/hooks";

/** Airport reference data: IATA → name, city, country, IANA zone, coordinates. */
export interface Airport {
  iata: string;
  name: string;
  city: string;
  country: string;
  tz: string;
  lat: number;
  lon: number;
}

const SEED: Airport[] = [
  {
    iata: "AMS",
    name: "Amsterdam Schiphol",
    city: "Amsterdam",
    country: "NL",
    tz: "Europe/Amsterdam",
    lat: 52.3086,
    lon: 4.7639,
  },
  {
    iata: "LHR",
    name: "London Heathrow",
    city: "London",
    country: "GB",
    tz: "Europe/London",
    lat: 51.47,
    lon: -0.4543,
  },
  {
    iata: "BRU",
    name: "Brussels Airport",
    city: "Brussels",
    country: "BE",
    tz: "Europe/Brussels",
    lat: 50.9014,
    lon: 4.4844,
  },
  {
    iata: "CDG",
    name: "Paris Charles de Gaulle",
    city: "Paris",
    country: "FR",
    tz: "Europe/Paris",
    lat: 49.0097,
    lon: 2.5479,
  },
  {
    iata: "FRA",
    name: "Frankfurt",
    city: "Frankfurt",
    country: "DE",
    tz: "Europe/Berlin",
    lat: 50.0333,
    lon: 8.5706,
  },
  {
    iata: "PVG",
    name: "Shanghai Pudong",
    city: "Shanghai",
    country: "CN",
    tz: "Asia/Shanghai",
    lat: 31.1434,
    lon: 121.8052,
  },
  {
    iata: "PEK",
    name: "Beijing Capital",
    city: "Beijing",
    country: "CN",
    tz: "Asia/Shanghai",
    lat: 40.0801,
    lon: 116.5846,
  },
  {
    iata: "HKG",
    name: "Hong Kong",
    city: "Hong Kong",
    country: "HK",
    tz: "Asia/Hong_Kong",
    lat: 22.308,
    lon: 113.9185,
  },
  {
    iata: "JFK",
    name: "New York JFK",
    city: "New York",
    country: "US",
    tz: "America/New_York",
    lat: 40.6413,
    lon: -73.7781,
  },
];

let airports = SEED;
let byIata = new Map(airports.map((a) => [a.iata, a]));
let loadPromise: Promise<void> | undefined;
let full = false;
let loading = false;
let retryAt = 0;
/** After a failed bundle request, wait this long before the next call fetches again. */
const AIRPORTS_RETRY_MS = 15_000;

function parseAirports(value: unknown): Airport[] {
  if (!Array.isArray(value)) throw new TypeError("Airport data must be an array");

  return value.map((row: unknown) => {
    if (
      !Array.isArray(row) ||
      row.length !== 7 ||
      typeof row[0] !== "string" ||
      typeof row[1] !== "string" ||
      typeof row[2] !== "string" ||
      typeof row[3] !== "string" ||
      typeof row[4] !== "string" ||
      typeof row[5] !== "number" ||
      typeof row[6] !== "number" ||
      !Number.isFinite(row[5]) ||
      !Number.isFinite(row[6])
    ) {
      throw new TypeError("Airport data contains an invalid row");
    }

    return {
      iata: row[0],
      name: row[1],
      city: row[2],
      country: row[3],
      tz: row[4],
      lat: row[5],
      lon: row[6],
    };
  });
}

/**
 * Fetch the precached bundle; keep the small seed if it is unavailable. A success is kept for good.
 * A failure is not: the next call after `AIRPORTS_RETRY_MS` fetches again (calls before that get the
 * failed attempt's answer, so a busy caller does not hammer the network). Never rejects.
 */
export function loadAirports(): Promise<void> {
  if (loadPromise && (full || loading || Date.now() < retryAt)) return loadPromise;
  loading = true;
  const attempt: Promise<void> = (async () => {
    try {
      const response = await fetch("/ref/airports.json");
      if (!response.ok) return fail();

      const loaded = parseAirports(await response.json());
      if (loaded.length === 0) return fail();
      airports = loaded;
      byIata = new Map(loaded.map((airport) => [airport.iata, airport]));
      full = true;
    } catch {
      // The seed remains usable when the bundle is unavailable or malformed.
      fail();
    } finally {
      loading = false;
    }
  })();
  loadPromise = attempt;
  return attempt;
}

function fail() {
  retryAt = Date.now() + AIRPORTS_RETRY_MS;
}

/** True once the full bundle (not just the seed) is in place. */
export const airportsFull = () => full;

/** Every airport loaded (the small seed until the bundle arrives). */
export function allAirports(): readonly Airport[] {
  return airports;
}

export function airport(iata: string): Airport | null {
  return byIata.get(iata.toUpperCase()) ?? null;
}

/** The coordinates for an airport, only when both values are present and finite. */
export function airportLatLon(iata: string): { lat: number; lon: number } | null {
  const a = airport(iata);
  return a && Number.isFinite(a.lat) && Number.isFinite(a.lon) ? { lat: a.lat, lon: a.lon } : null;
}

/**
 * Best matches first: the exact code, then codes, cities and names that start with the text, then
 * a city or name word that starts with it, then any other place it appears. Within a rank the
 * file's order (by code) holds. With 5,000 airports an unranked filter put "lon" → AVV, AYP, BCN.
 */
export function searchAirports(text: string, limit = 8): Airport[] {
  const q = text.trim().toLowerCase();
  if (!q) return [];
  const ranked: { a: Airport; rank: number; i: number }[] = [];
  airports.forEach((a, i) => {
    const rank = matchRank(a, q);
    if (rank >= 0) ranked.push({ a, rank, i });
  });
  ranked.sort((x, y) => x.rank - y.rank || x.i - y.i);
  return ranked.slice(0, limit).map((r) => r.a);
}

function matchRank(a: Airport, q: string): number {
  const iata = a.iata.toLowerCase();
  const city = a.city.toLowerCase();
  const name = a.name.toLowerCase();
  if (iata === q) return 0;
  if (iata.startsWith(q)) return 1;
  if (city.startsWith(q)) return 2;
  if (name.startsWith(q)) return 3;
  const wordStart = (s: string) => s.split(/[\s\-/(),.]+/).some((w) => w.startsWith(q));
  if (wordStart(city) || wordStart(name)) return 4;
  if (city.includes(q) || name.includes(q)) return 5;
  return -1;
}

// Load in the background; synchronous lookups use SEED until it resolves.
let loaded = false;
void loadAirports().then(() => {
  loaded = true;
});

/** True once the bundle has loaded (or failed, leaving the seed): the full lookup is in place. */
export const airportsLoaded = () => loaded;

/** City name from the bundled reference data, else the code. */
export function cityOf(iata: string): string {
  return airport(iata)?.city ?? iata;
}

/**
 * True once the full airport bundle is in (or failed, leaving the seed). Re-renders the caller
 * when it lands; a screen that reads `airport()` or `cityOf()` calls this to redraw then.
 */
export function useAirportsReady(): boolean {
  const [ready, setReady] = useState(airportsLoaded());
  useEffect(() => {
    if (ready) return;
    let live = true;
    void loadAirports().then(() => {
      if (live) setReady(true);
    });
    return () => {
      live = false;
    };
  }, [ready]);
  return ready;
}
