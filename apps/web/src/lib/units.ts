import type { UserSettings } from "@jetward/core";

/*
 * Unit text for distances, altitudes, speeds, vertical rates and headings, in the units chosen in
 * Settings. Shared by the Flight profile and the Live card. Pure.
 */

export type Units = Pick<UserSettings, "distance" | "altitude" | "speed">;

const KM_PER = { km: 1, mi: 1.609344, nm: 1.852 } as const;
const KMH_PER = { kmh: 1, kt: 1.852, mph: 1.609344 } as const;
const SPEED_UNIT = { kmh: "km/h", kt: "kt", mph: "mph" } as const;
const group = (n: number) => Math.round(n).toLocaleString("en-GB");

const M_PER_FT = 0.3048;
/** Below this vertical rate (ft/min, either way) the plane is "Level". */
export const LEVEL_FPM = 200;

export const distanceText = (km: number, u: Units) =>
  `${group(km / KM_PER[u.distance])} ${u.distance}`;

/** Flight profile altitude: nearest 100 ft, or nearest 50 m. */
export function altitudeText(ft: number, u: Units): string {
  return u.altitude === "ft"
    ? `${group(Math.round(ft / 100) * 100)} ft`
    : `${group(Math.round((ft * M_PER_FT) / 50) * 50)} m`;
}

/** Live altitude: nearest 100 ft above 10,000 ft, else 50 ft; metres to the nearest 10. */
export function liveAltitudeText(ft: number, u: Units): string {
  const v = Math.max(0, ft);
  if (u.altitude === "m") return `${group(Math.round((v * M_PER_FT) / 10) * 10)} m`;
  const step = v > 10_000 ? 100 : 50;
  return `${group(Math.round(v / step) * step)} ft`;
}

export const speedText = (kmh: number, u: Units) =>
  `${group(kmh / KMH_PER[u.speed])} ${SPEED_UNIT[u.speed]}`;

/** Ground speed given in knots (what the live feed carries). */
export const speedKtText = (kt: number, u: Units) => speedText(kt * KMH_PER.kt, u);

/**
 * Vertical rate from ft/min: "Level" under 200 ft/min, else an arrow and the rate to the nearest
 * 100 ft/min, or metres per second to one decimal in the metric altitude setting.
 */
export function verticalRateText(fpm: number, u: Pick<Units, "altitude">): string {
  if (Math.abs(fpm) < LEVEL_FPM) return "Level";
  const arrow = fpm > 0 ? "↑" : "↓";
  const rounded = Math.round(Math.abs(fpm) / 100) * 100;
  if (u.altitude === "m") return `${arrow} ${((rounded * M_PER_FT) / 60).toFixed(1)} m/s`;
  return `${arrow} ${group(rounded)} ft/min`;
}

const COMPASS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"] as const;

/** Track over ground: whole degrees (no leading zeros) and the 8-point compass, "274° W". */
export function headingText(deg: number): string {
  const d = ((Math.round(deg) % 360) + 360) % 360;
  const point = COMPASS[Math.floor(((d + 22.5) % 360) / 45)] as string;
  return `${d}° ${point}`;
}
