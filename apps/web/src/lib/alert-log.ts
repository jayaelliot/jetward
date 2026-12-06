import type { AlertEntry } from "@jetward/core";
import { friendHref } from "../flights/friend-view.ts";
import { flightHref } from "../flights/row-model.ts";

/** Pure parts of the alert log: which icon an entry gets, and whether its push failed. */

export type AlertIconKey = "delay" | "cancelled" | "takeoff" | "landing" | "belt" | "info";

/**
 * The kind icon on an entry's disc: triangle-alert for a delay, circle-x for a cancellation,
 * plane-takeoff or plane-landing, luggage for the belt, info for anything else.
 */
export function alertIconKey(kind: string): AlertIconKey {
  switch (kind) {
    case "delay":
      return "delay";
    case "cancelled":
      return "cancelled";
    case "took_off":
      return "takeoff";
    case "landed":
      return "landing";
    case "belt":
      return "belt";
    default:
      return "info";
  }
}

/** Push outcomes that mean "nothing went wrong" (worker `PushOutcome`); `skipped` is deliberate. */
const FINE = new Set(["sent", "partial", "skipped", "quiet"]);

/** The line under an entry that was held back on purpose by quiet hours, else null. */
export const quietNote = (pushStatus: string | null) =>
  pushStatus === "quiet" ? "Not sent: quiet hours" : null;

/**
 * True when we know the push didn't reach a device: failed, no device, no key, or held back by the
 * daily cap. Entries without a status (the shared "changes" rows, old rows) say nothing.
 */
export function pushNotDelivered(pushStatus: string | null): boolean {
  return pushStatus != null && pushStatus !== "" && !FINE.has(pushStatus);
}

/**
 * Where an entry opens, or null (shown, not tappable: no dead link). Your own flights open when
 * they are on the device. A friend's alert opens that friend's flight while the server says it can
 * still be opened (`friendOpen`: not hidden, not removed, within the 7-day hold).
 */
export function alertHref(a: AlertEntry, known: ReadonlySet<string>): string | null {
  if (a.friendId != null) return a.friendOpen ? friendHref(a.flightId, a.friendId) : null;
  return known.has(a.flightId) ? flightHref(a.flightId) : null;
}
