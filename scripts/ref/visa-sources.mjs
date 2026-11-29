// Pure parts of the visa matrix build: read the honru09 tidy CSV, synthesise the home
// diagonal, encode the rows, and diff against a second source (visualpharm). No network
// here; fetch-visa-data.mjs does the fetching. Tested in apps/web/test/visa-sources.test.ts.
import { parseCsv } from "./csv.mjs";

export const EXPECTED = 199;
export const ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** honru09 `status` -> our category. Anything else fails the build. */
const HONRU_STATUS = {
  "visa free": "visa-free",
  "visa on arrival": "visa-on-arrival",
  eta: "eta",
  "e-visa": "e-visa",
  "visa required": "visa-required",
  "no admission": "no-admission",
};

/** visualpharm (Passport Index tidy) cell words -> our category. */
const TIDY_WORDS = {
  "-1": "home",
  "visa free": "visa-free",
  "visa on arrival": "visa-on-arrival",
  eta: "eta",
  "e-visa": "e-visa",
  "visa required": "visa-required",
  "no admission": "no-admission",
};

const ISO2 = /^[A-Z]{2}$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const HONRU_COLUMNS = [
  "passport_code",
  "destination_code",
  "status",
  "max_stay_days",
  "last_verified",
];

/** honru09 row -> [category, days]. Days only for visa-free; blank means "visa free, no limit given". */
export function classifyHonru(status, maxStayDays) {
  const category = HONRU_STATUS[status.trim().toLowerCase()];
  if (!category) throw new Error(`Unknown visa status: ${JSON.stringify(status)}`);
  if (category !== "visa-free") return [category, null];
  const raw = maxStayDays.trim();
  if (raw === "") return [category, null];
  if (/^\d+$/.test(raw)) {
    const days = Number(raw);
    if (days >= 1 && days <= 365) return [category, days];
  }
  throw new Error(`Bad max_stay_days for a visa-free row: ${JSON.stringify(maxStayDays)}`);
}

/**
 * Parses the honru09 tidy CSV. Returns `countries` (sorted ISO2), `cells` ("AA>BB" -> [category,
 * days]) for the off-diagonal pairs, and `latestVerified` (newest valid last_verified, or null).
 * Fails loudly unless it is exactly 199 passports x 198 other destinations, once each.
 */
export function parseHonru(text, { today = new Date() } = {}) {
  const rows = parseCsv(text);
  const first = rows[0];
  if (!first) throw new Error("honru09 CSV has no rows");
  for (const column of HONRU_COLUMNS) {
    if (!(column in first)) throw new Error(`honru09 CSV is missing the column ${column}`);
  }
  const cells = new Map();
  const passports = new Set();
  const destinations = new Set();
  const limit = new Date(today.getTime() + 2 * 86_400_000).toISOString().slice(0, 10);
  let latestVerified = null;
  for (const row of rows) {
    const passport = row.passport_code;
    const destination = row.destination_code;
    if (!ISO2.test(passport) || !ISO2.test(destination)) {
      throw new Error(`Bad country code in row ${passport} -> ${destination}`);
    }
    if (passport === destination) throw new Error(`Unexpected home row for ${passport}`);
    const key = `${passport}>${destination}`;
    if (cells.has(key)) throw new Error(`Duplicate pair ${key}`);
    cells.set(key, classifyHonru(row.status, row.max_stay_days));
    passports.add(passport);
    destinations.add(destination);
    const verified = row.last_verified.trim();
    if (ISO_DATE.test(verified) && verified <= limit) {
      if (latestVerified === null || verified > latestVerified) latestVerified = verified;
    }
  }
  if (passports.size !== EXPECTED) {
    throw new Error(`Expected ${EXPECTED} passports, got ${passports.size}`);
  }
  if (destinations.size !== EXPECTED) {
    throw new Error(`Expected ${EXPECTED} destinations, got ${destinations.size}`);
  }
  for (const code of destinations) {
    if (!passports.has(code)) throw new Error(`Destination ${code} is not a passport`);
  }
  const expectedRows = EXPECTED * (EXPECTED - 1);
  if (cells.size !== expectedRows) {
    throw new Error(`Expected ${expectedRows} routes, got ${cells.size}`);
  }
  return { countries: [...passports].sort(), cells, latestVerified };
}

/**
 * Encodes the cells into the output shape (see fetch-visa-data.mjs): `categories` is the list of
 * distinct [category, days] values, `rows` maps each passport to one base-62 char per destination.
 * The diagonal is synthesised as "home".
 */
export function encodeMatrix(countries, cells) {
  const categories = [];
  const index = new Map();
  const rows = {};
  for (const passport of countries) {
    let encoded = "";
    for (const destination of countries) {
      const [category, days] =
        passport === destination ? ["home", null] : (cells.get(`${passport}>${destination}`) ?? []);
      if (!category) throw new Error(`Missing pair ${passport} -> ${destination}`);
      const key = `${category}|${days ?? ""}`;
      if (!index.has(key)) {
        index.set(key, categories.length);
        categories.push([category, days]);
      }
      const at = index.get(key);
      if (at >= ALPHABET.length) throw new Error("Too many distinct cell values");
      encoded += ALPHABET[at];
    }
    rows[passport] = encoded;
  }
  return { categories, rows };
}

/** The [category, days] of one pair in an encoded matrix, or undefined for an unknown code. */
export function cellOf(matrix, passport, destination) {
  const column = matrix.countries.indexOf(destination);
  const encoded = matrix.rows[passport];
  if (column < 0 || encoded === undefined) return undefined;
  return matrix.categories[ALPHABET.indexOf(encoded[column])];
}

/** One visualpharm tidy cell -> category (day counts are ignored). */
export function tidyCategory(raw) {
  const value = raw.trim().toLowerCase();
  if (value in TIDY_WORDS) return TIDY_WORDS[value];
  if (/^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 365) return "visa-free";
  throw new Error(`Unknown value in the cross-check CSV: ${JSON.stringify(raw)}`);
}

/** Parses visualpharm's passport-index-tidy-iso2.csv into a Map "AA>BB" -> category. */
export function parseTidy(text) {
  const rows = parseCsv(text);
  const out = new Map();
  for (const row of rows) {
    const passport = row.Passport?.trim();
    const destination = row.Destination?.trim();
    if (!ISO2.test(passport ?? "") || !ISO2.test(destination ?? "")) {
      throw new Error(`Bad code in cross-check row ${passport} -> ${destination}`);
    }
    out.set(`${passport}>${destination}`, tidyCategory(row.Requirement ?? ""));
  }
  if (out.size === 0) throw new Error("Cross-check CSV has no rows");
  return out;
}

/**
 * Compares our matrix with another category map, ignoring day counts and the diagonal.
 * Returns the number of pairs both have (`compared`), every disagreement (`total`), and the
 * disagreements for the `watch` passports (`watched`, sorted by passport then destination).
 */
export function diffCategories(matrix, other, watch) {
  const watched = [];
  let total = 0;
  let compared = 0;
  for (const passport of matrix.countries) {
    for (const destination of matrix.countries) {
      if (passport === destination) continue;
      const theirs = other.get(`${passport}>${destination}`);
      if (theirs === undefined) continue;
      compared += 1;
      const ours = cellOf(matrix, passport, destination)[0];
      if (ours === theirs) continue;
      total += 1;
      if (watch.includes(passport)) watched.push({ passport, destination, ours, theirs });
    }
  }
  watched.sort((a, b) =>
    a.passport === b.passport
      ? a.destination.localeCompare(b.destination)
      : a.passport.localeCompare(b.passport),
  );
  return { compared, total, watched };
}

/** Validates scripts/ref/visa-watch.json: a list of ISO2 passport codes. */
export function validateWatch(watch, countries) {
  if (!Array.isArray(watch)) throw new Error("visa-watch must be a list of passport codes");
  for (const code of watch) {
    if (typeof code !== "string" || !countries.includes(code)) {
      throw new Error(`visa-watch: unknown passport ${JSON.stringify(code)}`);
    }
  }
  return watch;
}
