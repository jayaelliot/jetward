/** A flight designator: airline code (IATA 2-char or ICAO 3-letter) plus number. */
export interface FlightDesignator {
  carrier: string;
  number: string;
}

const RE = /^([A-Z0-9]{2}|[A-Z]{3})\s*-?\s*0*(\d{1,4}[A-Z]?)$/;

/**
 * Parses one-string input such as "XX261", "KL 1521", "kl-0123" or "CXA8571".
 * Leading zeros in the number are dropped. Returns null when it isn't a flight designator.
 */
export function parseFlightNumber(input: string): FlightDesignator | null {
  const s = input.trim().toUpperCase();
  const m = RE.exec(s);
  if (!m) return null;
  const carrier = m[1] as string;
  const number = m[2] as string;
  if (/^\d\d$/.test(carrier)) return null; // no airline code is two digits
  return { carrier, number };
}

/** Display form: "KL 1521". */
export function formatFlightNumber(d: FlightDesignator): string {
  return `${d.carrier} ${d.number}`;
}

/**
 * Canonical key of a shared flight row: operating carrier + number + local departure date +
 * origin, e.g. "KL1521-2026-11-05-AMS". Codeshare numbers are labels on the user link instead.
 */
export function canonicalKey(
  operatingCarrier: string,
  number: string,
  depDate: string,
  originIata: string,
): string {
  return `${operatingCarrier.toUpperCase()}${number.toUpperCase()}-${depDate}-${originIata.toUpperCase()}`;
}

/** "YYYY-MM-DD" check (calendar-valid). */
export function isIsoDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}
