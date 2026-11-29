import type { Env } from "../env.ts";

/**
 * City names for the share page. The Worker has no airport table of its own; the web app's
 * reference file (`/ref/airports.json`, rows [iata, name, city, ...]) is in the static assets, so
 * it is read from there once per isolate. If that fails, the page leaves the city out (honest
 * data, never a placeholder) and tries again after a minute.
 */
export type CityLookup = (iata: string) => string | undefined;

let cities: Map<string, string> | null = null;
let retryAt = 0;

export async function loadCities(env: Env, now = Date.now()): Promise<CityLookup> {
  if (!cities && now >= retryAt) {
    try {
      const res = await env.ASSETS.fetch(new Request("https://assets.invalid/ref/airports.json"));
      const rows: unknown = res.ok ? await res.json() : null;
      if (!Array.isArray(rows)) throw new Error("airports.json is not a list");
      const map = new Map<string, string>();
      for (const r of rows) {
        if (Array.isArray(r) && typeof r[0] === "string" && typeof r[2] === "string") {
          map.set(r[0], r[2]);
        }
      }
      cities = map;
    } catch {
      retryAt = now + 60_000;
    }
  }
  const map = cities;
  return (iata) => map?.get(iata);
}
