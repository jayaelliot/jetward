import type { UserSettings } from "@jetward/core";

export type DistanceUnit = UserSettings["distance"];

export const int = (n: number) => Math.round(n).toLocaleString("en-GB");

export const plural = (
  n: number,
  one: string,
  many: string,
  format: (value: number) => string = int,
) => `${format(n)} ${n === 1 ? one : many}`;

export const unitWords: Record<DistanceUnit, string> = {
  km: "kilometres",
  mi: "miles",
  nm: "nautical miles",
};

const KM_PER: Record<DistanceUnit, number> = { km: 1, mi: 1.609344, nm: 1.852 };

/** "12 March 2019" from "YYYY-MM-DD". */
export function longDate(iso: string): string {
  const t = Date.parse(`${iso}T00:00:00Z`);
  if (Number.isNaN(t)) return iso;
  return new Date(t).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** "8 November" (no year: the visa page already says it). */
export function dayMonth(iso: string): string {
  const t = Date.parse(`${iso}T00:00:00Z`);
  if (Number.isNaN(t)) return iso;
  return new Date(t).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  });
}

/** "Mar 2019". */
export function monthYear(iso: string): string {
  const t = Date.parse(`${iso}T00:00:00Z`);
  if (Number.isNaN(t)) return iso.slice(0, 4);
  const d = new Date(t);
  return `${d.toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" }).slice(0, 3)} ${d.getUTCFullYear()}`;
}

/** "12 Nov 2026" for compact record notes. */
export function shortDate(iso: string): string {
  const t = Date.parse(`${iso}T00:00:00Z`);
  if (Number.isNaN(t)) return iso;
  return new Date(t).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** "Germany, Japan and Brazil". */
export function listOf(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** Distance in the user's unit, whole numbers with grouping: { value: "61,840", unit: "km" }. */
export function distance(km: number, unit: DistanceUnit): { value: string; unit: string } {
  return { value: int(km / KM_PER[unit]), unit };
}

/**
 * The line under the hero: how far that is around the Earth. Under a tenth it says how much of
 * the way; about once (0.95–1.05) it says once; otherwise one decimal.
 */
export function aroundTheEarth(times: number): string {
  if (times <= 0) return "";
  if (times < 0.1) return `${Math.max(1, Math.round(times * 100))}% of the way around the Earth`;
  if (times >= 0.95 && times < 1.05) return "Once around the Earth";
  return `${times.toFixed(1)} times around the Earth`;
}

/** A number with a small unit after it ("98" "h"); `parts` can carry two ("10" h "05" m). */
export interface Value {
  parts: { n: string; u?: string }[];
}

/** Total flight time: whole hours, minutes under one hour. */
export function hoursValue(sec: number): Value {
  const min = Math.round(sec / 60);
  if (min < 60) return { parts: [{ n: String(min), u: "min" }] };
  return { parts: [{ n: int(min / 60), u: "h" }] };
}

/** One flight's duration: "10h 05m", or "55m". */
export function durationValue(sec: number): Value {
  const min = Math.round(sec / 60);
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h === 0) return { parts: [{ n: String(m), u: "m" }] };
  return {
    parts: [
      { n: String(h), u: "h" },
      { n: String(m).padStart(2, "0"), u: "m" },
    ],
  };
}

/** "10 hours 5 minutes", for screen readers. */
export function spokenDuration(sec: number): string {
  const min = Math.round(sec / 60);
  const h = Math.floor(min / 60);
  const m = min % 60;
  const hs = h ? `${h} ${h === 1 ? "hour" : "hours"}` : "";
  const ms = m || !h ? `${m} ${m === 1 ? "minute" : "minutes"}` : "";
  return [hs, ms].filter(Boolean).join(" ");
}

/**
 * The document number on the cover and the holder page: the first eight letters and digits of the
 * account id, upper case. A real, stable identifier of this holder, not an invented one.
 */
export function documentNumber(userId: string | null | undefined): string | null {
  const s = (userId ?? "").replace(/[^a-z0-9]/gi, "").toUpperCase();
  return s.length >= 4 ? s.slice(0, 8) : null;
}

/** "10 h 59 m" (spaced, for the Flights teaser). */
export function spacedDuration(sec: number): string {
  return durationValue(sec)
    .parts.map((p) => `${p.n} ${p.u ?? ""}`.trim())
    .join(" ");
}

export function holderAirTime(sec: number): string {
  const totalHours = Math.round(sec / 3600);
  if (totalHours < 24) return `${int(totalHours)} h in the air`;
  const days = Math.floor(totalHours / 24);
  const hours = totalHours % 24;
  return `${int(days)} d${hours ? ` ${hours} h` : ""} in the air`;
}

export function spokenAirTime(sec: number): string {
  const totalHours = Math.round(sec / 3600);
  if (totalHours < 24) return `${totalHours} ${totalHours === 1 ? "hour" : "hours"} in the air`;
  const days = Math.floor(totalHours / 24);
  const hours = totalHours % 24;
  return `${days} ${days === 1 ? "day" : "days"}${hours ? ` ${hours} ${hours === 1 ? "hour" : "hours"}` : ""} in the air`;
}

export function yearAirTime(sec: number): string {
  return `${hoursValue(sec)
    .parts.map((part) => `${part.n} ${part.u ?? ""}`)
    .join(" ")} in the air`;
}

export function durationText(sec: number): string {
  const parts = durationValue(sec).parts;
  if (parts.length === 1 && parts[0]?.u === "m") return `${parts[0].n} min`;
  return parts.map((part) => `${part.n}${part.u ?? ""}`).join(" ");
}
