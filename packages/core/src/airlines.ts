import airlineData from "./data/airlines.json" with { type: "json" };
import preferredData from "./data/airlines-preferred.json" with { type: "json" };

type AirlineRow = readonly [icao: string, iata: string, name: string, country: string];

const airlines: AirlineRow[] = airlineData.map((row, index) => {
  const [icao, iata, name, country] = row;
  if (
    row.length !== 4 ||
    icao === undefined ||
    iata === undefined ||
    name === undefined ||
    country === undefined
  ) {
    throw new Error(`Invalid airline reference row at index ${index}`);
  }
  return [icao, iata, name, country];
});
const byIcao = new Map(airlines.map((airline) => [airline[0], airline]));

/**
 * IATA codes are not unique in the source data. A traveller means the passenger carrier:
 * `airlines-preferred.json` names the ICAO code to use for each shared IATA code; any other shared
 * code takes the first row in the table (sorted by ICAO), so the result never depends on luck.
 */
const preferred: Readonly<Record<string, string>> = preferredData;
const byIata = new Map<string, AirlineRow>();
for (const airline of airlines) {
  const current = byIata.get(airline[1]);
  const want = preferred[airline[1]];
  if (current === undefined || (want !== undefined && airline[0] === want)) {
    byIata.set(airline[1], airline);
  }
}

function normalizeCode(code: string): string {
  return code.trim().toUpperCase();
}

export function iataFromIcao(icao: string): string | null {
  return byIcao.get(normalizeCode(icao))?.[1] ?? null;
}

export function icaoFromIata(iata: string): string | null {
  return byIata.get(normalizeCode(iata))?.[0] ?? null;
}

export function airlineName(code: string): string | null {
  const normalizedCode = normalizeCode(code);
  return byIata.get(normalizedCode)?.[2] ?? byIcao.get(normalizedCode)?.[2] ?? null;
}
