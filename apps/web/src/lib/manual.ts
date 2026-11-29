import { distanceKm, emptyTimes, type FlightView, zonedToUtc } from "@jetward/core";
import type { ManualInput as AddFlightInput } from "./add-flight.ts";

export type ManualInput = AddFlightInput;

export type ManualResult =
  | {
      ok: true;
      body: Record<string, unknown>;
      preview: FlightView;
      /** Days after departure the arrival falls on, −1 to 2 (the form says "arrives next day"). */
      arrivesDayOffset: number;
    }
  | { ok: false; error: string };

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

function addDays(iso: string, n: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

/**
 * Turns the manual form into the API body and a preview card. Times are local to each
 * airport and converted with `zonedToUtc`; the arrival lands on the first day (from the day before
 * departure) that puts it after departure, so a night flight arrives "next day" and a date-line
 * crossing eastbound arrives "the previous day".
 */
export function buildManual(input: ManualInput, nowSec: number): ManualResult {
  const carrier = input.carrier.trim().toUpperCase();
  const number = input.number
    .trim()
    .toUpperCase()
    .replace(/^0+(?=\d)/, "");
  if (carrier && !/^[A-Z0-9]{2,3}$/.test(carrier)) {
    return { ok: false, error: "The airline code is two or three letters or digits, like KL." };
  }
  if (number && !/^\d{1,4}[A-Z]?$/.test(number)) {
    return { ok: false, error: "The flight number is up to four digits, like 1521." };
  }
  if (!!carrier !== !!number) {
    return { ok: false, error: "Give both the airline code and the number, or leave both empty." };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date) || Number.isNaN(Date.parse(input.date))) {
    return { ok: false, error: "Pick the departure date." };
  }
  if (!input.origin) return { ok: false, error: "Choose where the flight leaves from." };
  if (!input.dest) return { ok: false, error: "Choose where the flight lands." };
  if (input.origin.iata === input.dest.iata) {
    return { ok: false, error: "Origin and destination are the same airport." };
  }
  if (!HHMM.test(input.depTime)) return { ok: false, error: "Enter the departure time as HH:MM." };
  if (!HHMM.test(input.arrTime)) return { ok: false, error: "Enter the arrival time as HH:MM." };

  const { origin, dest } = input;
  const dep = zonedToUtc(input.date, input.depTime, origin.tz);
  // Start a day early: eastbound across the date line a flight lands on the previous local date
  // (AKL 10 Nov 10:00 → HNL 9 Nov 20:00). The first day after departure is the shortest flight.
  let offset = -1;
  let arr = zonedToUtc(addDays(input.date, offset), input.arrTime, dest.tz);
  while (arr <= dep && offset < 2) {
    offset++;
    arr = zonedToUtc(addDays(input.date, offset), input.arrTime, dest.tz);
  }
  if (arr <= dep || arr - dep > 30 * 3600) {
    return { ok: false, error: "Those times don't fit together. Check the times and airports." };
  }

  const aircraftType = input.aircraftType.trim().toUpperCase();
  const tail = input.tail.trim().toUpperCase();
  const body: Record<string, unknown> = {
    ...(carrier ? { carrier, number } : {}),
    date: input.date,
    origin: { iata: origin.iata, tz: origin.tz, lat: origin.lat, lon: origin.lon },
    dest: { iata: dest.iata, tz: dest.tz, lat: dest.lat, lon: dest.lon },
    dep,
    arr,
    depLocal: input.depTime,
    ...(aircraftType ? { aircraftType: aircraftType.slice(0, 20) } : {}),
    ...(tail ? { tail: tail.slice(0, 12) } : {}),
  };

  const times = emptyTimes();
  times.gateDep = { firstSeen: dep, scheduled: dep };
  times.gateArr = { firstSeen: arr, scheduled: arr };
  const preview: FlightView = {
    id: "tmp-preview",
    etag: "local",
    label: carrier ? `${carrier} ${number}` : "Manual flight",
    marketing: null,
    carrier,
    number,
    depDate: input.date,
    origin: { iata: origin.iata, tz: origin.tz, lat: origin.lat, lon: origin.lon },
    dest: { iata: dest.iata, tz: dest.tz, lat: dest.lat, lon: dest.lon },
    state: {
      status: arr < nowSec ? "arrived" : "scheduled",
      times,
      depTerminal: null,
      depGate: null,
      arrTerminal: null,
      arrGate: null,
      arrBelt: null,
      aircraftType: aircraftType || null,
      tail: tail || null,
    },
    divertedTo: null,
    distanceKm: Math.round(distanceKm(origin, dest)),
    inbound: null,
    adsb: null,
    lastCheckedAt: null,
    checkNowAt: null,
    manual: true,
    role: "traveller",
    booking: { seat: null, cabin: null, reason: null, notes: null, pnr: null },
    fieldTimes: {},
    createdAt: nowSec,
  };
  return { ok: true, body, preview, arrivesDayOffset: offset };
}
