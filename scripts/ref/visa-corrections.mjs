// Hand-kept corrections to the visa matrix: rules that changed after the Passport Index
// snapshot. The list lives in visa-corrections.json (hand-editable); fetch-visa-data.mjs
// validates it against the parsed snapshot and writes it to the output as `overrides`.
// Expiry is decided at run time (packages/core/src/visa/entry.ts), not here.

export const CATEGORIES = [
  "visa-free",
  "visa-on-arrival",
  "eta",
  "e-visa",
  "visa-required",
  "no-admission",
];

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Checks `corrections` against the snapshot cells and returns the `overrides` list for the output.
 * `snapshot(passport, destination)` -> [category, days] | undefined (undefined = unknown code).
 * Throws on unknown codes, unknown categories, the home diagonal, bad dates and any correction
 * whose value equals the snapshot (stale: upstream caught up, delete the entry).
 */
export function validateCorrections(corrections, snapshot) {
  if (!Array.isArray(corrections)) throw new Error("visa-corrections must be a list");
  const seen = new Set();
  return corrections.map((c, n) => {
    const label = `Correction #${n + 1} (${c?.passport} -> ${c?.destination})`;
    const fail = (why) => {
      throw new Error(`${label}: ${why}`);
    };
    const passport = typeof c.passport === "string" ? c.passport.toUpperCase() : "";
    const destination = typeof c.destination === "string" ? c.destination.toUpperCase() : "";
    const current = snapshot(passport, destination);
    if (!current) fail("unknown passport or destination code");
    if (passport === destination) fail("a passport cannot be corrected for its home country");
    if (!CATEGORIES.includes(c.category)) fail(`unknown category ${JSON.stringify(c.category)}`);
    const days = c.days ?? null;
    if (c.category === "visa-free") {
      if (days !== null && !(Number.isInteger(days) && days >= 1 && days <= 365)) {
        fail("days must be 1..365 or null");
      }
    } else if (days !== null) {
      fail("days only applies to visa-free");
    }
    const until = c.until ?? null;
    if (!ISO_DATE.test(c.from ?? "")) fail("from must be YYYY-MM-DD");
    if (until !== null && !ISO_DATE.test(until)) fail("until must be YYYY-MM-DD or null");
    if (until !== null && until < c.from) fail("until is before from");
    if (!ISO_DATE.test(c.checked ?? "")) fail("checked must be YYYY-MM-DD");
    if (!/^https:\/\//.test(c.source ?? "")) fail("source must be an https URL");
    if (current[0] === c.category && current[1] === days) {
      fail("same as the snapshot (stale correction; remove it)");
    }
    const key = `${passport}>${destination}`;
    if (seen.has(key)) fail("duplicate correction");
    seen.add(key);
    return {
      passport,
      destination,
      category: c.category,
      days,
      until,
      checked: c.checked,
      source: c.source,
    };
  });
}
