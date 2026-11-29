import type { PassportData } from "@jetward/core";
import { cityOf } from "../../ref/airports.ts";
import {
  type DistanceUnit,
  distance,
  durationText,
  int,
  longDate,
  plural,
  shortDate,
  spacedDuration,
  spokenDuration,
  unitWords,
} from "./format.ts";
import type { RecordRow, RecordsModel } from "./model.ts";

/** A record row as a teaser: "Northernmost · Tromsø". */
function recordTeaser(row: RecordRow): { teaser: string; teaserSpoken: string } {
  return { teaser: `${row.label} · ${row.value}`, teaserSpoken: row.spoken };
}

export function recordGroupsOf(data: PassportData, unit: DistanceUnit): RecordsModel["groups"] {
  const t = data.totals;
  const longest = t.longestFlight;
  const extras = data.extras;
  const shortest = extras.shortestFlight;

  const recordGroups: RecordsModel["groups"] = [];
  const pushGroup = (
    title: string,
    rows: RecordRow[],
    headline?: { teaser: string; teaserSpoken: string },
  ) => {
    const first = rows[0];
    if (!first) return;
    recordGroups.push({ title, rows, ...(headline ?? recordTeaser(first)) });
  };
  const recordRow = (
    label: string,
    value: string,
    note: string | null,
    spoken: string,
  ): RecordRow => ({
    label,
    value,
    note,
    spoken,
  });
  const routeRecord = (label: string, flight: NonNullable<typeof longest>): RecordRow => {
    const route = `${flight.origin} – ${flight.dest}`;
    const duration = durationText(flight.durationSec);
    return recordRow(
      label,
      route,
      duration,
      `${label}: ${cityOf(flight.origin)} to ${cityOf(flight.dest)}, ${spokenDuration(flight.durationSec)}`,
    );
  };
  const flightRows: RecordRow[] = [];
  if (longest) flightRows.push(routeRecord("Longest", longest));
  if (shortest) flightRows.push(routeRecord("Shortest", shortest));
  const furthest = extras.extremes.furthestFromHome;
  if (furthest) {
    const d = distance(furthest.distanceKm, unit);
    flightRows.push(
      recordRow(
        "Furthest from home",
        cityOf(furthest.iata),
        `${d.value} ${d.unit}`,
        `Furthest from home: ${cityOf(furthest.iata)}, ${d.value} ${unitWords[unit]}`,
      ),
    );
  }
  if (extras.biggestYear && data.years.length > 1) {
    const d = distance(extras.biggestYear.distanceKm, unit);
    flightRows.push(
      recordRow(
        "Biggest year",
        String(extras.biggestYear.year),
        `${d.value} ${d.unit}`,
        `Biggest year: ${extras.biggestYear.year}, ${d.value} ${unitWords[unit]}`,
      ),
    );
  }
  // The Flights headline is the longest flight's duration, not its route.
  pushGroup(
    "Flights",
    flightRows,
    longest
      ? {
          teaser: `Longest · ${spacedDuration(longest.durationSec)}`,
          teaserSpoken: `Longest flight ${spokenDuration(longest.durationSec)}`,
        }
      : undefined,
  );

  const compassRows: RecordRow[] = [];
  for (const [label, value, axis] of [
    ["Northernmost", extras.extremes.northernmost, "lat"],
    ["Southernmost", extras.extremes.southernmost, "lat"],
    ["Easternmost", extras.extremes.easternmost, "lon"],
    ["Westernmost", extras.extremes.westernmost, "lon"],
  ] as const) {
    if (!value) continue;
    const coord = axis === "lat" ? value.lat : value.lon;
    const direction = axis === "lat" ? (coord < 0 ? "S" : "N") : coord < 0 ? "W" : "E";
    const position = `${Math.round(Math.abs(coord))}° ${direction}`;
    compassRows.push(
      recordRow(
        label,
        cityOf(value.iata),
        position,
        `${label}: ${cityOf(value.iata)}, ${position}`,
      ),
    );
  }
  pushGroup("Compass", compassRows);

  const monthNames = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
  ];
  const weekdayNames = [
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
    "Sunday",
  ];
  const habitRows: RecordRow[] = [];
  const busiestMonth = extras.habits.busiestMonth;
  if (busiestMonth) {
    const month = monthNames[busiestMonth.month - 1] ?? String(busiestMonth.month);
    habitRows.push(
      recordRow(
        "Busiest month",
        month,
        plural(busiestMonth.flights, "flight", "flights"),
        `Busiest month: ${month}, ${plural(busiestMonth.flights, "flight", "flights")}`,
      ),
    );
  }
  const favouriteWeekday = extras.habits.favouriteWeekday;
  if (favouriteWeekday) {
    const weekday = weekdayNames[favouriteWeekday.weekday] ?? String(favouriteWeekday.weekday);
    habitRows.push(
      recordRow(
        "Favourite day",
        weekday,
        plural(favouriteWeekday.flights, "flight", "flights"),
        `Favourite day: ${weekday}, ${plural(favouriteWeekday.flights, "flight", "flights")}`,
      ),
    );
  }
  if (extras.habits.redEyes > 0) {
    const share = Math.round((extras.habits.redEyes / t.flights) * 100);
    habitRows.push(
      recordRow(
        "Red-eyes",
        plural(extras.habits.redEyes, "flight", "flights"),
        `${share}% of flights`,
        `Red-eyes: ${plural(extras.habits.redEyes, "flight", "flights")}, ${share}% of flights`,
      ),
    );
  }
  habitRows.push(
    recordRow(
      "By day and by night",
      `${int(extras.habits.dayFlights)} day · ${int(extras.habits.nightFlights)} night`,
      null,
      `By day and by night: ${plural(extras.habits.dayFlights, "day flight", "day flights")} and ${plural(extras.habits.nightFlights, "night flight", "night flights")}`,
    ),
  );
  if (extras.habits.dayFlights + extras.habits.nightFlights > 0) {
    pushGroup("Habits", habitRows);
  }

  const punctuality = extras.punctuality;
  if (punctuality) {
    const onTimePct = Math.round(punctuality.onTimeShare * 100);
    const avgDuration = durationText(punctuality.avgDepDelaySec);
    const worstDuration = durationText(punctuality.worst.delaySec);
    const punctualRows: RecordRow[] = [
      recordRow(
        "On time",
        `${onTimePct}%`,
        `of ${plural(punctuality.tracked, "flight", "flights")} with recorded times`,
        `On time: ${onTimePct}% of ${plural(punctuality.tracked, "flight", "flights")} with recorded times`,
      ),
      recordRow(
        "Average delay",
        avgDuration,
        null,
        `Average delay: ${spokenDuration(punctuality.avgDepDelaySec)}`,
      ),
    ];
    // Every tracked flight on time: there is no longest delay to show.
    if (punctuality.worst.delaySec > 0) {
      punctualRows.push(
        recordRow(
          "Longest delay",
          worstDuration,
          `${punctuality.worst.origin} – ${punctuality.worst.dest} · ${shortDate(punctuality.worst.date)}`,
          `Longest delay: ${spokenDuration(punctuality.worst.delaySec)}, ${cityOf(punctuality.worst.origin)} to ${cityOf(punctuality.worst.dest)}, ${longDate(punctuality.worst.date)}`,
        ),
      );
    }
    pushGroup("Punctuality", punctualRows);
  }
  return recordGroups;
}
