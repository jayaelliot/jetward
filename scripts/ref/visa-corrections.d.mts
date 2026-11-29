export interface VisaOverride {
  passport: string;
  destination: string;
  category: string;
  days: number | null;
  until: string | null;
  checked: string;
  source: string;
}

export const CATEGORIES: string[];
export function validateCorrections(
  corrections: unknown,
  snapshot: (passport: string, destination: string) => [string, number | null] | undefined,
): VisaOverride[];
