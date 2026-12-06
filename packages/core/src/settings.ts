import { type AlertGroups, DEFAULT_ALERT_GROUPS } from "./alerts.ts";

/** Per-user settings, stored as user.settings_json. Every field optional on disk. */
/** Quiet hours: a daily window, "HH:MM" in the receiver's home zone. */
export interface QuietHours {
  on: boolean;
  from: string;
  to: string;
}

export const DEFAULT_QUIET_HOURS: QuietHours = { on: false, from: "23:00", to: "07:00" };

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** A stored quiet-hours value with bad parts replaced by the defaults. */
export function readQuietHours(stored: unknown): QuietHours {
  const q = (stored && typeof stored === "object" ? stored : {}) as Partial<QuietHours>;
  return {
    on: q.on === true,
    from: typeof q.from === "string" && HHMM.test(q.from) ? q.from : DEFAULT_QUIET_HOURS.from,
    to: typeof q.to === "string" && HHMM.test(q.to) ? q.to : DEFAULT_QUIET_HOURS.to,
  };
}

export interface UserSettings {
  alertGroups: AlertGroups;
  speed: "kmh" | "kt" | "mph";
  altitude: "m" | "ft";
  distance: "km" | "mi" | "nm";
  /** Times shown in the airport's zone, the user's own zone, or both. */
  timeMode: "airport" | "mine" | "both";
  theme: "system" | "light" | "dark";
  /** The soft push explanation was dismissed with "Not now". */
  pushPromptDismissed: boolean;
  /**
   * Passport home airport (IATA), or null for the automatic choice, most departures. Pinning it stops past years' stamps moving when the busiest airport changes.
   */
  homeAirport: string | null;
  /** Friends' alerts only; runs in the zone of the home airport. */
  quietHours: QuietHours;
}

export const DEFAULT_SETTINGS: UserSettings = {
  alertGroups: DEFAULT_ALERT_GROUPS,
  speed: "kmh",
  altitude: "m",
  distance: "km",
  timeMode: "airport",
  theme: "system",
  pushPromptDismissed: false,
  homeAirport: null,
  quietHours: DEFAULT_QUIET_HOURS,
};

/** Merges stored (possibly partial or stale) settings over the defaults. */
export function readSettings(stored: unknown): UserSettings {
  const s = (stored && typeof stored === "object" ? stored : {}) as Partial<UserSettings>;
  const home = s.homeAirport;
  return {
    ...DEFAULT_SETTINGS,
    ...s,
    alertGroups: { ...DEFAULT_ALERT_GROUPS, ...(s.alertGroups ?? {}) },
    homeAirport:
      typeof home === "string" && /^[A-Za-z]{3}$/.test(home.trim())
        ? home.trim().toUpperCase()
        : null,
    quietHours: readQuietHours(s.quietHours),
  };
}
