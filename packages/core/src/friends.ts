import type { AlertKind, FriendAlertLevel } from "./alerts.ts";
import type { QuietHours } from "./settings.ts";

/*
 * Friends: the defaults a new connection starts at, and the words for the four
 * alert levels. Wording is ours. `{name}` stands for the friend's first name.
 */

/** A new connection: both people can see each other's flights, alerts at Landed. */
export const FRIEND_DEFAULTS: { canSee: boolean; alertLevel: FriendAlertLevel } = {
  canSee: true,
  alertLevel: "landed",
};

export interface AlertLevelInfo {
  value: FriendAlertLevel;
  label: string;
  /** The line under the label; `{name}` is replaced by the friend's first name. */
  sub: string;
  /** The short form in the friends list ("Landed alerts"). */
  word: string;
}

export const ALERT_LEVELS: readonly AlertLevelInfo[] = [
  {
    value: "none",
    label: "None",
    sub: "{name}'s flights still show in your list.",
    word: "No alerts",
  },
  {
    value: "landed",
    label: "Landed",
    sub: "When {name} lands, or if the flight is cancelled or diverted.",
    word: "Landed alerts",
  },
  {
    value: "basics",
    label: "Basics",
    sub: "Also delays, take-off and 1 h before landing.",
    word: "Basics",
  },
  {
    value: "everything",
    label: "Everything",
    sub: "Also gate, belt and the inbound plane.",
    word: "Everything",
  },
];

export const isAlertLevel = (v: unknown): v is FriendAlertLevel =>
  ALERT_LEVELS.some((l) => l.value === v);

/** The level's sub line with the friend's name filled in. */
export function alertLevelSub(level: AlertLevelInfo, name: string): string {
  return level.sub.replaceAll("{name}", name);
}

/** The list word for a level ("Landed alerts"); an unknown level reads as the default. */
export function alertLevelWord(level: FriendAlertLevel): string {
  return (ALERT_LEVELS.find((l) => l.value === level) ?? ALERT_LEVELS[1])?.word ?? "";
}

/** The higher of two friend alert levels (none < landed < basics < everything). */
export function higherLevel(a: FriendAlertLevel, b: FriendAlertLevel): FriendAlertLevel {
  const order: FriendAlertLevel[] = ["none", "landed", "basics", "everything"];
  return order.indexOf(a) >= order.indexOf(b) ? a : b;
}

/** Kinds that go through quiet hours: the flight's outcome matters at any hour. */
export const QUIET_EXEMPT: ReadonlySet<AlertKind> = new Set(["landed", "cancelled", "diverted"]);

/** Minutes since local midnight in `tz` at `at` (epoch seconds); null for an unknown zone. */
export function localMinutes(at: number, tz: string): number | null {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: tz,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(new Date(at * 1000));
    const h = Number(parts.find((p) => p.type === "hour")?.value);
    const m = Number(parts.find((p) => p.type === "minute")?.value);
    return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null;
  } catch {
    return null;
  }
}

const minutesOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/**
 * Whether `at` falls in the quiet window in `tz` (the receiver's home zone). Off, no zone or
 * from == to: never. The window may cross midnight (23:00 to 07:00); `from` is in, `to` is out.
 * The local time of day comes from `Intl`, so a DST day follows the clock on the wall.
 */
export function inQuietHours(q: QuietHours, tz: string | null, at: number): boolean {
  if (!q.on || !tz) return false;
  const from = minutesOf(q.from);
  const to = minutesOf(q.to);
  if (from === to) return false;
  const now = localMinutes(at, tz);
  if (now == null) return false;
  return from < to ? now >= from && now < to : now >= from || now < to;
}
