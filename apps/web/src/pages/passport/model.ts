/*
 * The Passport's page model: every string, number and order the booklet shows,
 * built from core's `computePassport` result. Pure; the components only lay it out.
 */
import type { PassportData, PassportStamp, PassportYear } from "@jetward/core";
import { cityOf } from "../../ref/airports.ts";
import { countryName } from "../../ref/country-names.ts";
import { regionOf, type StampRegion, stampDate, tiltOf } from "../../ui/stamp.ts";
import {
  aroundTheEarth,
  type DistanceUnit,
  dayMonth,
  distance,
  documentNumber,
  durationValue,
  holderAirTime,
  hoursValue,
  int,
  listOf,
  longDate,
  monthYear,
  plural,
  spokenAirTime,
  spokenDuration,
  unitWords,
  type Value,
  yearAirTime,
} from "./format.ts";
import {
  aircraftRows,
  airlineRows,
  airportRows,
  rankTeaser,
  routeRows,
  tailRows,
} from "./ranks.ts";
import { recordGroupsOf } from "./records.ts";

// The formatting helpers moved to ./format.ts, the rank helpers to ./ranks.ts; re-exported so
// callers and tests keep importing them from here.
export {
  aroundTheEarth,
  dayMonth,
  distance,
  documentNumber,
  durationValue,
  hoursValue,
  listOf,
  longDate,
  monthYear,
  spokenDuration,
  type Value,
} from "./format.ts";
export { rankTeaser } from "./ranks.ts";

const AIRLINES_TITLE = "Top airlines";
const AIRCRAFT_TITLE = "Top aircraft";
const TAILS_TITLE = "Flown more than once";

interface Cell {
  label: string;
  value: Value;
  /** A short line under the value (Longest: the route). */
  sub?: string;
  /** What VoiceOver reads for the whole cell. */
  spoken: string;
}

export interface HolderModel {
  initial: string;
  name: string;
  since: string | null;
  hero: { value: string; unit: string };
  heroSpoken: string;
  heroSub: string;
  cells: Cell[];
  ident: string;
}

interface StampModel {
  country: string;
  name: string;
  region: StampRegion;
  date: string;
  /** "08 NOV", as printed in the stamp. */
  printed: string;
  tilt: number;
  /** ", first landed 8 November": read after the name. */
  spoken: string;
  flightId: string;
}

export interface YearModel {
  year: number;
  spokenTitle: string;
  sub: string;
  foot: { text: string; spoken: string };
  biggest: boolean;
  biggestLabel: string | null;
  stamps: StampModel[];
  /** Flights counted that year. */
  flights: number;
  /** The closed row's second line: "3 new · 9 flights", or "No new countries · 9 flights". */
  rowSub: string;
  /** What VoiceOver reads for the closed row: "2023, 3 new countries, 9 flights". */
  rowSpoken: string;
  /** "No new countries this year." when there are no stamps. */
  empty: string | null;
  /** Countries visited again this year (not home), or null. */
  again: string | null;
}

/** The year row's second line: k new countries, f flights. Singular at one. */
export function rowSub(newCountries: number, flights: number): string {
  const f = plural(flights, "flight", "flights");
  return newCountries > 0 ? `${int(newCountries)} new · ${f}` : `No new countries · ${f}`;
}

/** The year row's spoken label: "2023, 1 new country, 9 flights, biggest year". */
export function rowSpoken(
  year: number,
  newCountries: number,
  flights: number,
  biggest: boolean,
): string {
  const k =
    newCountries > 0 ? plural(newCountries, "new country", "new countries") : "no new countries";
  return `${year}, ${k}, ${plural(flights, "flight", "flights")}${biggest ? ", biggest year" : ""}`;
}

export interface RankRow {
  key: string;
  label: string;
  /** A quieter second line (an airport's connections). */
  note: string | null;
  count: number;
  /** Bar length, 0–100, against the first row. */
  pct: number;
  spoken: string;
}

export interface RoutesModel {
  sub: string;
  home: string | null;
  homeCity: string | null;
  /** The frequency legend: least and most flown route. */
  minCount: number;
  maxCount: number;
  minWidth: number;
  maxWidth: number;
  mapLabel: string;
}

export interface RecordRow {
  label: string;
  value: string;
  note: string | null;
  spoken: string;
}

interface RecordGroup {
  title: string;
  rows: RecordRow[];
  /** The closed row's second line: the headline record, "Longest · 10 h 59 m". */
  teaser: string;
  teaserSpoken: string;
}

export interface RecordsModel {
  title: string;
  sub: string;
  groups: RecordGroup[];
}

/** One Top-lists row: a closed teaser with the #1 entry, the ranked bars when open. */
export interface TopList {
  /** Disclosure id, "top-routes". */
  id: string;
  title: string;
  rows: RankRow[];
  /** The airport-style lists give the label column more room. */
  wide: boolean;
  /** "AMS – LHR · 8". */
  teaser: string;
  teaserSpoken: string;
}

export interface PassportModel {
  cover: { name: string; line: string | null };
  holder: HolderModel;
  /** Newest year first. */
  years: YearModel[];
  records: RecordsModel;
  /** Non-empty lists only, in display order. */
  topLists: TopList[];
  routes: RoutesModel;
}

function stampModel(s: PassportStamp): StampModel {
  const region = s.region ? regionOf(s.country) : "other";
  return {
    country: s.country,
    name: countryName(s.country),
    region,
    date: s.date,
    printed: stampDate(s.date),
    tilt: tiltOf(s.country),
    spoken: `, first landed ${dayMonth(s.date)}`,
    flightId: s.flightId,
  };
}

function yearModel(
  y: PassportYear,
  homeCountry: string | null,
  biggest: boolean,
  unit: DistanceUnit,
): YearModel {
  const stamped = new Set(y.stamps.map((s) => s.country));
  const again = y.countryCodes
    .filter((c) => !stamped.has(c) && c !== homeCountry)
    .map(countryName)
    .sort((a, b) => a.localeCompare(b, "en"));
  const sub =
    y.flights === 0
      ? plural(y.countries || y.stamps.length, "country", "countries")
      : `${plural(y.countries, "country", "countries")} · ${plural(y.flights, "flight", "flights")}`;
  return {
    year: y.year,
    spokenTitle: biggest ? `${y.year}, Biggest year` : String(y.year),
    sub,
    foot: {
      text: `${distance(y.distanceKm, unit).value} ${unit} · ${yearAirTime(y.flightTimeSec)}`,
      spoken: `${distance(y.distanceKm, unit).value} ${unitWords[unit]} · ${spokenDuration(y.flightTimeSec)} in the air`,
    },
    biggest,
    biggestLabel: biggest ? "Biggest year" : null,
    stamps: y.stamps.map(stampModel),
    flights: y.flights,
    rowSub: rowSub(y.stamps.length, y.flights),
    rowSpoken: rowSpoken(y.year, y.stamps.length, y.flights, biggest),
    empty: y.stamps.length === 0 ? "No new countries this year." : null,
    again: again.length ? `Also visited ${listOf(again)}.` : null,
  };
}

export interface ModelInput {
  data: PassportData;
  name: string;
  userId: string | null;
  unit: DistanceUnit;
}

export function passportModel({ data, name, userId, unit }: ModelInput): PassportModel {
  const t = data.totals;
  const h = data.holder;
  const no = documentNumber(userId);
  const sinceDate = h.flyingSince?.date ?? null;
  const dist = distance(t.distanceKm, unit);
  const unitWord = unitWords[unit];
  const longest = t.longestFlight;
  const extras = data.extras;

  const cells: Cell[] = [
    {
      label: "Flights",
      value: { parts: [{ n: int(t.flights) }] },
      ...(t.longHaulFlights > 0 ? { sub: `${int(t.longHaulFlights)} long-haul` } : {}),
      spoken: `${plural(t.flights, "flight", "flights")}${t.longHaulFlights > 0 ? `, ${plural(t.longHaulFlights, "long-haul flight", "long-haul flights")}` : ""}`,
    },
    {
      label: "Flight time",
      value: hoursValue(t.flightTimeSec),
      ...(t.flightTimeSec >= 24 * 3600 ? { sub: holderAirTime(t.flightTimeSec) } : {}),
      spoken: `Flight time ${spokenDuration(t.flightTimeSec)}${t.flightTimeSec >= 24 * 3600 ? `, ${spokenAirTime(t.flightTimeSec)}` : ""}`,
    },
    {
      label: "Airports",
      value: { parts: [{ n: int(t.airports) }] },
      spoken: plural(t.airports, "airport", "airports"),
    },
    {
      label: "Countries",
      value: { parts: [{ n: int(t.countries) }] },
      spoken: plural(t.countries, "country", "countries"),
    },
    {
      label: "Airlines",
      value: { parts: [{ n: int(t.airlines) }] },
      spoken: plural(t.airlines, "airline", "airlines"),
    },
    longest
      ? {
          label: "Longest",
          value: durationValue(longest.durationSec),
          sub: `${longest.origin} – ${longest.dest}`,
          spoken: `Longest flight ${spokenDuration(longest.durationSec)}, ${cityOf(longest.origin)} to ${cityOf(longest.dest)}`,
        }
      : { label: "Longest", value: { parts: [{ n: "–" }] }, spoken: "No longest flight yet" },
  ];

  const ident = [
    no ? `No. ${no}` : null,
    h.homeAirport ? `Home ${h.homeAirport}` : null,
    sinceDate ? `Issued ${monthYear(sinceDate)}` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const moon =
    t.distanceKm <= 0
      ? ""
      : h.timesToMoon < 1
        ? `${Math.round(h.timesToMoon * 100)}% of the way to the Moon`
        : `${h.timesToMoon.toFixed(1)} times to the Moon`;
  const earth = aroundTheEarth(h.timesAroundEarth);
  const holder: HolderModel = {
    initial: (name.trim()[0] ?? "?").toUpperCase(),
    name,
    since: sinceDate ? `Flying since ${longDate(sinceDate)}` : null,
    hero: dist,
    heroSpoken: `${dist.value} ${unitWord} flown`,
    heroSub: [earth, moon].filter(Boolean).join(" · "),
    cells,
    ident,
  };

  // The tag only means something once there are at least two years to compare.
  const biggestYear = data.years.length > 1 ? (extras.biggestYear?.year ?? null) : null;
  const years = [...data.years]
    .reverse()
    .map((y) => yearModel(y, h.homeCountry, y.year === biggestYear, unit));

  const home = h.homeAirport;
  const routes = routeRows(data.topRoutes, home);
  const airports = airportRows(data.topAirports);
  const airlines = airlineRows(extras.topAirlines);
  const aircraft = aircraftRows(extras.topAircraft);
  const tails = tailRows(extras.tails);

  const all = data.routes;
  const fromHome = all.filter((r) => r.touchesHome).length;
  const counts = all.map((r) => r.count);
  const widths = all.map((r) => r.widthPx);
  const homeCity = home ? cityOf(home) : null;
  const busiest = all[0];
  const mapLabel = [
    `Map of your ${plural(all.length, "route", "routes")}`,
    home && fromHome ? `, ${int(fromHome)} from ${homeCity}` : "",
    busiest
      ? `. Most flown: ${cityOf(busiest.a)} and ${cityOf(busiest.b)}, ${plural(busiest.count, "flight", "flights")}.`
      : ".",
  ].join("");

  const topLists: TopList[] = [];
  for (const [id, title, rows, wide] of [
    ["top-routes", "Top routes", routes, false],
    ["top-airports", "Top airports", airports, true],
    ["top-airlines", AIRLINES_TITLE, airlines, true],
    ["top-aircraft", AIRCRAFT_TITLE, aircraft, true],
    ["top-tails", TAILS_TITLE, tails, true],
  ] as const) {
    const teaser = rankTeaser(rows);
    if (teaser) topLists.push({ id, title, rows, wide, ...teaser });
  }

  return {
    cover: {
      name,
      line:
        [no ? `No. ${no}` : null, sinceDate ? `since ${sinceDate.slice(0, 4)}` : null]
          .filter(Boolean)
          .join(" · ") || null,
    },
    holder,
    years,
    records: { title: "Records", sub: "Lifetime highlights", groups: recordGroupsOf(data, unit) },
    topLists,
    routes: {
      sub: plural(all.length, "route", "routes"),
      home,
      homeCity,
      minCount: counts.length ? Math.min(...counts) : 0,
      maxCount: counts.length ? Math.max(...counts) : 0,
      minWidth: widths.length ? Math.min(...widths) : 0,
      maxWidth: widths.length ? Math.max(...widths) : 0,
      mapLabel,
    },
  };
}
