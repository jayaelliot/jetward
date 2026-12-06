export type CsvRow = Record<string, string>;
export type RunwayRow = [string, number, number, number, string, number, number, number, number];
export type NavaidRow = [string, string, string, number, number, number];

export function bearingDeg(lat1: number, lon1: number, lat2: number, lon2: number): number;
export function identToIata(airportRows: CsvRow[], iataSet: Set<string>): Map<string, string>;
export function buildRunways(
  runwayRows: CsvRow[],
  airportRows: CsvRow[],
  iataSet: Set<string>,
): Record<string, RunwayRow[]>;
export function buildNavaids(navaidRows: CsvRow[]): NavaidRow[];
export type GateRow = [string, number, number];
export function buildGates(
  elements: {
    type?: string;
    lat?: number;
    lon?: number;
    tags?: Record<string, string> | undefined;
  }[],
): GateRow[];
