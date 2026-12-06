/**
 * Airport gates worldwide (OpenStreetMap contributors, ODbL; scripts/ref/build-gates.mjs), loaded
 * the first time the map is close enough to draw gate badges.
 */

/** [name, lat, lon] */
export type GateRow = [ref: string, lat: number, lon: number];

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

export function parseGates(value: unknown): GateRow[] {
  if (!Array.isArray(value)) throw new TypeError("Gate data must be an array");
  for (const r of value as unknown[]) {
    if (
      !Array.isArray(r) ||
      r.length !== 3 ||
      typeof r[0] !== "string" ||
      !finite(r[1]) ||
      !finite(r[2])
    ) {
      throw new TypeError("Gate data contains an invalid row");
    }
  }
  return value as GateRow[];
}

let promise: Promise<GateRow[]> | undefined;

/** Fetch once and keep the promise; a failure clears it so the next call retries. */
export function loadGates(): Promise<GateRow[]> {
  promise ??= (async () => {
    const response = await fetch("/ref/gates.json");
    if (!response.ok) throw new Error(`gates ${response.status}`);
    return parseGates(await response.json());
  })();
  promise.catch(() => {
    promise = undefined;
  });
  return promise;
}
