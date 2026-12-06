// Writes visa-matrix.synthetic.json next to this file: a made-up entry-rules matrix with the same
// shape and size as the real one (199 passports x 199 destinations), used by the tests so they run
// without the real dataset (which the public repository does not ship; see scripts/ref/fetch-visa-data.mjs).
// The cell values are NOT real visa rules: they come from a fixed hash plus the handful of
// scenario cells below that the tests rely on. Run: node packages/core/test/data/make-visa-matrix-synthetic.mjs
import { writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const COUNTRIES =
  "AD AE AF AG AL AM AO AR AT AU AZ BA BB BD BE BF BG BH BI BJ BN BO BR BS BT BW BY BZ CA CD CF CG CH CI CL CM CN CO CR CU CV CY CZ DE DJ DK DM DO DZ EC EE EG ER ES ET FI FJ FM FR GA GB GD GE GH GM GN GQ GR GT GW GY HK HN HR HT HU ID IE IL IN IQ IR IS IT JM JO JP KE KG KH KI KM KN KP KR KW KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MG MH MK ML MM MN MO MR MT MU MV MW MX MY MZ NA NE NG NI NL NO NP NR NZ OM PA PE PG PH PK PL PS PT PW PY QA RO RS RU RW SA SB SC SD SE SG SI SK SL SM SN SO SR SS ST SV SY SZ TD TG TH TJ TL TM TN TO TR TT TV TW TZ UA UG US UY UZ VA VC VE VN VU WS XK YE ZA ZM ZW".split(
    " ",
  );
const SCHENGEN = new Set(
  "AT BE BG CH CZ DE DK EE ES FI FR GR HR HU IS IT LI LT LU LV MT NL NO PL PT RO SE SI SK".split(
    " ",
  ),
);
/** Passports that get "mostly visa-free" rows. */
const STRONG = new Set("NL DE FR GB US JP CA AU ES IT SE CH KR SG NZ".split(" "));
const ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** Cells the tests assert on, as "FROM>TO": [category, days]. */
const SCENARIO = {
  "DE>JP": ["visa-free", 90],
  "FR>JP": ["visa-free", 90],
  "DE>BR": ["visa-free", 90],
  "DE>US": ["eta", null],
  "DE>GB": ["eta", null],
  "DE>FR": ["visa-free", null],
  "US>GB": ["eta", null],
  "JP>TH": ["visa-free", 30],
  "VN>DE": ["visa-required", null],
  "CN>US": ["visa-required", null],
  "CN>DE": ["visa-required", null],
  "XK>DE": ["visa-free", 90],
  "AU>CN": ["visa-free", 30],
  "CA>CN": ["visa-free", 30],
};

const hash = (i, j) => (Math.imul(i + 1, 2654435761) ^ Math.imul(j + 1, 40503)) >>> 0;

function cell(from, to, i, j) {
  if (from === to) return ["home", null];
  const forced = SCENARIO[`${from}>${to}`];
  if (forced) return forced;
  if (SCHENGEN.has(from) && SCHENGEN.has(to)) return ["visa-free", null];
  const h = hash(i, j) % 20;
  if (STRONG.has(from)) {
    if (h < 2) return ["e-visa", null];
    if (h < 4) return ["visa-on-arrival", null];
    if (h < 6) return ["visa-required", null];
    if (h < 7) return ["eta", null];
    if (h < 8) return ["no-admission", null];
    return ["visa-free", h % 3 === 0 ? 30 : h % 3 === 1 ? 60 : 90];
  }
  if (h < 8) return ["visa-required", null];
  if (h < 11) return ["e-visa", null];
  if (h < 13) return ["visa-on-arrival", null];
  if (h < 14) return ["no-admission", null];
  if (h < 15) return ["eta", null];
  return ["visa-free", h % 2 === 0 ? 30 : 90];
}

const categories = [];
const rows = {};
COUNTRIES.forEach((from, i) => {
  rows[from] = COUNTRIES.map((to, j) => {
    const c = cell(from, to, i, j);
    let k = categories.findIndex((x) => x[0] === c[0] && x[1] === c[1]);
    if (k < 0) k = categories.push(c) - 1;
    return ALPHABET[k];
  }).join("");
});

const out = {
  source:
    "Synthetic test fixture (same shape as visafreely.com via honru09/visa-requirements-dataset; not real data)",
  dataDate: "2026-01-15",
  generatedAt: "2026-01-15T00:00:00.000Z",
  countries: COUNTRIES,
  categories,
  rows,
  overrides: [],
};
const here = dirname(fileURLToPath(import.meta.url));
writeFileSync(resolve(here, "visa-matrix.synthetic.json"), `${JSON.stringify(out)}\n`);
console.log(`Wrote ${COUNTRIES.length} passports, ${categories.length} cell values.`);
