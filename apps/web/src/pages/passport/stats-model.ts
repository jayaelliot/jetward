import type { PassportData } from "@jetward/core";
import type { DistanceUnit } from "./format.ts";
import { distance, hoursValue, int, spokenDuration, unitWords } from "./format.ts";

export interface PassportStat {
  label: string;
  value: string;
  suffix?: string;
  spoken: string;
}

/** The six compact totals shown beside the desktop Passport map. */
export function statsOf(data: PassportData, unit: DistanceUnit): PassportStat[] {
  const totals = data.totals;
  const dist = distance(totals.distanceKm, unit);
  const time = hoursValue(totals.flightTimeSec).parts[0];
  const timeValue = time?.n ?? "0";
  const timeSuffix = time?.u;

  return [
    {
      label: "Flights",
      value: int(totals.flights),
      spoken: `Flights ${int(totals.flights)}`,
    },
    {
      label: "Distance",
      value: dist.value,
      suffix: dist.unit,
      spoken: `Distance ${dist.value} ${unitWords[unit]}`,
    },
    {
      label: "Flight time",
      value: timeValue,
      ...(timeSuffix ? { suffix: timeSuffix } : {}),
      spoken: `Flight time ${spokenDuration(totals.flightTimeSec)}`,
    },
    {
      label: "Airports",
      value: int(totals.airports),
      spoken: `Airports ${int(totals.airports)}`,
    },
    {
      label: "Countries",
      value: int(totals.countries),
      spoken: `Countries ${int(totals.countries)}`,
    },
    {
      label: "Airlines",
      value: int(totals.airlines),
      spoken: `Airlines ${int(totals.airlines)}`,
    },
  ];
}
