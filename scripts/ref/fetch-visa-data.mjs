// Generates apps/web/public/ref/visa-matrix.json (the entry-rules matrix) from the upstream dataset
// honru09/visa-requirements-dataset (https://github.com/honru09/visa-requirements-dataset; data by
// visafreely.com: verification layer CC BY 4.0, seed rows MIT). The file is NOT part of the
// public repository, because the dataset's own upstream (Passport Index) rights are unclear; each
// deployment generates its own copy:
//   pnpm ref:visa            (then `pnpm build` and deploy as usual)
// Without the file the app still works: the entry-rules screens show "not installed on this server".
// Run it again whenever you want fresher data (monthly, and before trips). Fails loudly if the CSV
// shape changes. Afterwards it prints a cross-check against visualpharm/visa-free-dataset
// (disagreements for the passports in visa-watch.json); that part only prints and only warns if the
// download fails. Keep the credit on the Data sources screen when you use the data.
//
// Output shape (decoded by packages/core/src/visa/entry.ts):
//   countries   ISO2 list; the column order of every row string
//   categories  one entry per distinct cell value: [category, visaFreeDays | null]
//   rows        passport ISO2 -> string with one char per destination (countries order); the char
//               is the index into categories written in base 62 (0-9 a-z A-Z)
//   overrides   hand-kept corrections (scripts/ref/visa-corrections.json), applied at run time
//               by entry.ts while today <= until; the snapshot value counts again afterwards
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { validateCorrections } from "./visa-corrections.mjs";
import {
  cellOf,
  diffCategories,
  encodeMatrix,
  parseHonru,
  parseTidy,
  validateWatch,
} from "./visa-sources.mjs";

const SOURCE_URL =
  "https://raw.githubusercontent.com/honru09/visa-requirements-dataset/main/visa-requirements.csv";
const COMMITS_URL =
  "https://api.github.com/repos/honru09/visa-requirements-dataset/commits?path=visa-requirements.csv&per_page=1";
const CROSS_CHECK_URL =
  "https://raw.githubusercontent.com/visualpharm/visa-free-dataset/master/passport-index-tidy-iso2.csv";
const SOURCE =
  "visafreely.com, via honru09/visa-requirements-dataset (CC BY 4.0 verification layer, MIT seed)";
if (process.argv.includes("--help") || process.argv.includes("-h")) {
  console.log(`Usage: pnpm ref:visa [--out PATH]

Downloads the visa-requirements table and writes apps/web/public/ref/visa-matrix.json
(or PATH), which the entry-rules screens read. Then build and deploy as usual.

Downloads:
  ${SOURCE_URL}
  ${COMMITS_URL}   (data date, only if the rows carry none)
  ${CROSS_CHECK_URL}   (cross-check, printed only)

Licence: ${SOURCE}. Upstream (Passport Index) terms are unverified.
Keep the credit on the Data sources screen. Indicative only: entry rules change.`);
  process.exit(0);
}
const here = dirname(fileURLToPath(import.meta.url));
const correctionsPath = resolve(here, "visa-corrections.json");
const watchPath = resolve(here, "visa-watch.json");
// `--out PATH` writes somewhere else (a deploy script can fetch into a fresh checkout).
const outIndex = process.argv.indexOf("--out");
const outputPath =
  outIndex > 0 && process.argv[outIndex + 1]
    ? resolve(process.argv[outIndex + 1])
    : resolve(here, "../../apps/web/public/ref/visa-matrix.json");

/** The commit date (YYYY-MM-DD) of the data file; only used when the rows carry no last_verified. */
async function commitDate() {
  const response = await fetch(COMMITS_URL, { headers: { accept: "application/vnd.github+json" } });
  if (!response.ok)
    throw new Error(`Commit date lookup failed (${response.status}): ${COMMITS_URL}`);
  const date = (await response.json())?.[0]?.commit?.committer?.date;
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}/.test(date)) {
    throw new Error("Commit date lookup returned no date");
  }
  return date.slice(0, 10);
}

async function crossCheck(matrix) {
  const watch = validateWatch(JSON.parse(await readFile(watchPath, "utf8")), matrix.countries);
  let other;
  try {
    const response = await fetch(CROSS_CHECK_URL);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    other = parseTidy(await response.text());
  } catch (error) {
    console.warn(`Cross-check skipped (visualpharm unavailable): ${error.message}`);
    return;
  }
  const { compared, total, watched } = diffCategories(matrix, other, watch);
  console.log(
    `\nCross-check vs visualpharm/visa-free-dataset (category only, ${compared} pairs): ${total} disagreements in all, ${watched.length} for ${watch.join(", ")}.`,
  );
  for (const { passport, destination, ours, theirs } of watched) {
    console.log(`  ${passport} -> ${destination}: honru09 ${ours}, visualpharm ${theirs}`);
  }
  console.log("Add a correction (visa-corrections.json) for anything official that both miss.");
}

async function main() {
  const response = await fetch(SOURCE_URL);
  if (!response.ok) throw new Error(`Download failed (${response.status}): ${SOURCE_URL}`);
  const { countries, cells, latestVerified } = parseHonru(await response.text());
  const { categories, rows } = encodeMatrix(countries, cells);
  const dataDate = latestVerified ?? (await commitDate());

  // Corrections on top of the base. Validated against it; stale or invalid ones stop the build.
  const corrections = JSON.parse(await readFile(correctionsPath, "utf8"));
  const matrix = { countries, categories, rows };
  const overrides = validateCorrections(corrections, (passport, destination) =>
    cellOf(matrix, passport, destination),
  );

  const output = {
    source: SOURCE,
    dataDate,
    generatedAt: new Date().toISOString(),
    countries,
    categories,
    rows,
    overrides,
  };
  const json = JSON.stringify(output);
  const size = Buffer.byteLength(json, "utf8");
  if (size > 120_000) throw new Error(`Visa matrix exceeds 120 kB (${size} bytes)`);
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${json}\n`, "utf8");
  console.log(
    `Wrote ${Object.keys(rows).length} passports, ${categories.length} cell values, ${overrides.length} overrides, data date ${dataDate} (${size} bytes).`,
  );
  await crossCheck(matrix);
}

await main();
