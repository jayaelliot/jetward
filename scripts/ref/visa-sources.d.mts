export type VisaCell = [string, number | null];

export interface EncodedMatrix {
  countries: string[];
  categories: VisaCell[];
  rows: Record<string, string>;
}

export interface Disagreement {
  passport: string;
  destination: string;
  ours: string;
  theirs: string;
}

export const EXPECTED: number;
export const ALPHABET: string;
export function classifyHonru(status: string, maxStayDays: string): VisaCell;
export function parseHonru(
  text: string,
  options?: { today?: Date },
): { countries: string[]; cells: Map<string, VisaCell>; latestVerified: string | null };
export function encodeMatrix(
  countries: string[],
  cells: Map<string, VisaCell>,
): { categories: VisaCell[]; rows: Record<string, string> };
export function cellOf(
  matrix: EncodedMatrix,
  passport: string,
  destination: string,
): VisaCell | undefined;
export function tidyCategory(raw: string): string;
export function parseTidy(text: string): Map<string, string>;
export function diffCategories(
  matrix: EncodedMatrix,
  other: Map<string, string>,
  watch: string[],
): { compared: number; total: number; watched: Disagreement[] };
export function validateWatch(watch: unknown, countries: string[]): string[];
