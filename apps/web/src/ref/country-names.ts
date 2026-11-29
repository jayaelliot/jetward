/**
 * Country names and search for the passport picker and the country list.
 * Names come from CLDR through Intl.DisplayNames, used as they come, with the code as the
 * fallback. No flags.
 */
let names: Intl.DisplayNames | null | undefined;

/** The English name of an ISO alpha-2 code ("JP" -> "Japan"), or the code itself. */
export function countryName(iso2: string): string {
  const code = iso2.toUpperCase();
  if (names === undefined) {
    try {
      names = new Intl.DisplayNames(["en"], { type: "region", fallback: "code" });
    } catch {
      names = null;
    }
  }
  try {
    const n = names?.of(code);
    return n && n !== code ? n : code;
  } catch {
    return code;
  }
}

/** Other names people type, matched like the real name. Keyed by ISO alpha-2. */
const COUNTRY_ALIASES: Readonly<Record<string, string>> = {
  GB: "uk britain england",
  US: "usa america",
  AE: "uae",
  NL: "holland",
  CZ: "czech republic",
};

/** Lower case, diacritics stripped, anything that is not a letter or digit becomes one space. */
export function foldText(s: string): string {
  return s
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/**
 * True when the query matches the start of any word of the name or an alias ("cote" finds
 * Côte d'Ivoire, "united st" finds United States), or, for a two-letter query, the ISO code.
 */
export function matchesCountry(iso2: string, query: string): boolean {
  const q = foldText(query);
  if (!q) return true;
  if (q.length === 2 && q === iso2.toLowerCase()) return true;
  const hay = ` ${foldText(countryName(iso2))} ${foldText(COUNTRY_ALIASES[iso2.toUpperCase()] ?? "")}`;
  return hay.includes(` ${q}`);
}

/** Codes sorted by English name. */
export function sortCountries(codes: readonly string[]): string[] {
  return [...codes].sort(
    (a, b) => countryName(a).localeCompare(countryName(b), "en") || (a < b ? -1 : 1),
  );
}

/** The codes that match, sorted by name. An empty query returns all of them. */
export function searchCountries(codes: readonly string[], query: string): string[] {
  return sortCountries(codes.filter((c) => matchesCountry(c, query)));
}

/** "Japan", "Japan and Canada", "Japan, Canada and Brazil". */
export function joinCountryNames(codes: readonly string[]): string {
  const n = codes.map(countryName);
  if (n.length <= 1) return n[0] ?? "";
  return `${n.slice(0, -1).join(", ")} and ${n[n.length - 1]}`;
}
