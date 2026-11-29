import type { Airport } from "../ref/airports.ts";
import type { PillTone } from "../ui/Pill.tsx";

/*
 * Pure bits of the Add flight sheet: what counts as unsaved input and how a
 * found leg's status is worded. Kept out of the component so they can be tested.
 */

export type AddStep = "form" | "looking" | "pick" | "adding" | "manual" | "airport";

/** Field shape shared by the manual form and its pure preview builder. */
export interface ManualInput {
  carrier: string;
  number: string;
  date: string;
  origin: Pick<Airport, "iata" | "tz" | "lat" | "lon"> | null;
  dest: Pick<Airport, "iata" | "tz" | "lat" | "lon"> | null;
  depTime: string;
  arrTime: string;
  aircraftType: string;
  tail: string;
}

/** The Add-flight picker returns full reference records for selected airports. */
export type ManualDraft = Omit<ManualInput, "origin" | "dest"> & {
  origin: Airport | null;
  dest: Airport | null;
};

export function emptyManual(today: string): ManualDraft {
  return {
    carrier: "",
    number: "",
    date: today,
    origin: null,
    dest: null,
    depTime: "",
    arrTime: "",
    aircraftType: "",
    tail: "",
  };
}

export function manualTouched(m: ManualInput, today: string): boolean {
  return (
    m.carrier.trim() !== "" ||
    m.number.trim() !== "" ||
    m.origin != null ||
    m.dest != null ||
    m.depTime !== "" ||
    m.arrTime !== "" ||
    m.aircraftType.trim() !== "" ||
    m.tail.trim() !== "" ||
    m.date !== today
  );
}

/**
 * Closing asks "Discard this flight?" only when something would be lost: a typed flight
 * number, a found flight not yet added, or a started manual form.
 */
export function addFlightDirty(
  step: AddStep,
  query: string,
  manual: ManualInput,
  today: string,
): boolean {
  switch (step) {
    case "form":
    case "looking":
      return query.trim() !== "";
    case "pick":
    case "adding":
      return true;
    case "manual":
    case "airport":
      return manualTouched(manual, today);
  }
}

export interface CandidateStatus {
  tone: PillTone;
  text: string;
  live?: boolean;
}

/** The status words of a found leg, always a word with a tone. */
export function candidateStatus(status: string): CandidateStatus {
  switch (status) {
    case "departed":
      return { tone: "ok", text: "In the air", live: true };
    case "landed":
      return { tone: "ok", text: "Landed" };
    case "arrived":
      return { tone: "ok", text: "Arrived" };
    case "cancelled":
      return { tone: "bad", text: "Cancelled" };
    case "diverted":
      return { tone: "bad", text: "Diverted" };
    default:
      return { tone: "neutral", text: "Scheduled" };
  }
}
