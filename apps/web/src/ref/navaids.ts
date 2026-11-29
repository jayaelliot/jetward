/** VOR, NDB and TACAN stations (OurAirports, public domain), loaded the first time the map zooms in. */

/** [ident, type, lat, lon] */
export type NavaidRow = [ident: string, type: string, lat: number, lon: number];

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

export function parseNavaids(value: unknown): NavaidRow[] {
  if (!Array.isArray(value)) throw new TypeError("Navaid data must be an array");
  for (const r of value as unknown[]) {
    if (
      !Array.isArray(r) ||
      r.length !== 4 ||
      typeof r[0] !== "string" ||
      typeof r[1] !== "string" ||
      !finite(r[2]) ||
      !finite(r[3])
    ) {
      throw new TypeError("Navaid data contains an invalid row");
    }
  }
  return value as NavaidRow[];
}

let promise: Promise<NavaidRow[]> | undefined;

/** Fetch once and keep the promise; a failure clears it so the next call retries. */
export function loadNavaids(): Promise<NavaidRow[]> {
  promise ??= (async () => {
    const response = await fetch("/ref/navaids.json");
    if (!response.ok) throw new Error(`navaids ${response.status}`);
    return parseNavaids(await response.json());
  })();
  promise.catch(() => {
    promise = undefined;
  });
  return promise;
}
