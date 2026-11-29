/** Runway ends by airport (OurAirports, public domain), loaded the first time the map zooms in. */

/** [leIdent, leLat, leLon, leHdgTrue, heIdent, heLat, heLon, heHdgTrue, lengthM] */
type RunwayRow = [
  leIdent: string,
  leLat: number,
  leLon: number,
  leHdg: number,
  heIdent: string,
  heLat: number,
  heLon: number,
  heHdg: number,
  lengthM: number,
];
export type RunwayData = Record<string, RunwayRow[]>;

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

export function parseRunways(value: unknown): RunwayData {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new TypeError("Runway data must be an object");
  }
  for (const rows of Object.values(value)) {
    if (!Array.isArray(rows)) throw new TypeError("Runway data contains an invalid airport");
    for (const r of rows as unknown[]) {
      if (
        !Array.isArray(r) ||
        r.length !== 9 ||
        typeof r[0] !== "string" ||
        typeof r[4] !== "string" ||
        ![1, 2, 3, 5, 6, 7, 8].every((i) => finite(r[i]))
      ) {
        throw new TypeError("Runway data contains an invalid row");
      }
    }
  }
  return value as RunwayData;
}

let promise: Promise<RunwayData> | undefined;

/** Fetch once and keep the promise; a failure clears it so the next call retries. */
export function loadRunways(): Promise<RunwayData> {
  promise ??= (async () => {
    const response = await fetch("/ref/runways.json");
    if (!response.ok) throw new Error(`runways ${response.status}`);
    return parseRunways(await response.json());
  })();
  promise.catch(() => {
    promise = undefined;
  });
  return promise;
}
