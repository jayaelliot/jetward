import { bestTime, type FlightView, isFinished } from "@jetward/core";
import { ApiError } from "../data/api.ts";
import { setFlightHidden } from "../data/friend-flights.ts";
import {
  ensureShareLink,
  knownShareLink,
  restoreShareLink,
  turnOffShareLink,
} from "../data/share-links.ts";
import { phaseOf } from "../lib/describe.ts";
import { getCachedMe } from "../lib/me.ts";
import { showToast } from "../lib/toast.ts";

/*
 * Sharing from a flight's page: the Share button, and "Copy share link" / "Turn off
 * share link" in the More menu. Everything here needs a connection; the link itself is the
 * server's (data/share-links.ts).
 */

const DAY = 86_400;

/**
 * Only the traveller shares, not a follower, and not once the flight has been over for more
 * than 24 h. The server decides in the end (a cancelled flight's 24 h count from its last status
 * change, which the app doesn't see: its scheduled departure stands in).
 */
export function canShare(f: FlightView, now: number): boolean {
  if (f.role !== "traveller" || f.id.startsWith("tmp-")) return false;
  const p = phaseOf(f, now);
  if (p.phase === "cancelled" || p.phase === "diverted") {
    const dep = bestTime(f.state.times.gateDep) ?? 0;
    return dep + DAY > now;
  }
  if (!isFinished(p.phase)) return true;
  const landed = f.state.times.rwyArr.actual ?? p.since ?? 0;
  return landed + DAY > now;
}

/** Friends see your flight until 6 h after it lands, as the server counts it. */
const FRIEND_HOLD = 6 * 3600;

/**
 * Whether friends can see this flight of yours right now (so "Hide from friends" and the
 * "Shared with N friends" line mean something): the traveller's tracked flight, until 6 h after
 * it lands (a cancelled flight: after its scheduled departure; the server counts from the last
 * change).
 */
export function visibleToFriends(f: FlightView, now: number): boolean {
  if (f.role !== "traveller" || f.manual || f.id.startsWith("tmp-")) return false;
  const p = phaseOf(f, now);
  if (p.phase === "cancelled" || p.phase === "diverted") {
    return (bestTime(f.state.times.gateDep) ?? 0) + FRIEND_HOLD > now;
  }
  if (!isFinished(p.phase)) return true;
  return (f.state.times.rwyArr.actual ?? p.since ?? 0) + FRIEND_HOLD > now;
}

/** The line under the freshness line, or null when there is nothing to say. */
export function sharingLine(opts: {
  hidden: boolean | undefined;
  friends: number | undefined;
  link: boolean;
  friendsVisible: boolean;
}): string | null {
  const parts: string[] = [];
  if (opts.friendsVisible) {
    if (opts.hidden) parts.push("Hidden from friends");
    else if (opts.friends != null && opts.friends > 0) {
      parts.push(`Shared with ${opts.friends} ${opts.friends === 1 ? "friend" : "friends"}`);
    }
  }
  if (opts.link) parts.push("1 link on");
  return parts.length ? parts.join(" · ") : null;
}

/** "Hide from friends" (checked) or showing the flight again. Needs a connection. */
export async function setHiddenFromFriends(f: FlightView, hidden: boolean, online: boolean) {
  if (!online) {
    showToast("Changing this needs a connection");
    return;
  }
  try {
    await setFlightHidden(f.id, hidden);
    showToast(hidden ? "Hidden from friends." : "Friends can see this flight again.");
  } catch (err) {
    if (err instanceof ApiError && err.offline) showToast("Changing this needs a connection");
    else showToast("Couldn't change that. Try again.");
  }
}

/** What a link preview and the share sheet say (the og:title of the page). */
export function shareTitle(f: FlightView): string {
  const name = getCachedMe()?.firstName ?? "";
  const route = `${f.label} ${f.origin.iata} → ${f.dest.iata}`;
  return name ? `${name} · ${route}` : route;
}

async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

function failureToast(err: unknown) {
  if (err instanceof ApiError) {
    if (err.offline) return showToast("Sharing needs a connection");
    if (err.code === "flight_ended")
      return showToast("This flight is over, so it can't be shared.");
    if (err.code === "share_unavailable") return showToast("Sharing isn't set up yet.");
  }
  showToast("Couldn't make the link. Try again.");
}

/** Copy the link to the clipboard with a toast. */
async function copyLink(url: string) {
  if (await copy(url)) showToast("Link copied.");
  else showToast("Couldn't copy the link. Try again.");
}

/** The Share button: make (or fetch) the link, then the system share sheet, else copy. */
export async function shareFlight(f: FlightView, online: boolean) {
  if (!online) {
    showToast("Sharing needs a connection");
    return;
  }
  let url: string;
  try {
    url = (knownShareLink(f.id) ?? (await ensureShareLink(f.id))).url;
  } catch (err) {
    failureToast(err);
    return;
  }
  if (typeof navigator.share === "function") {
    try {
      await navigator.share({ title: shareTitle(f), text: shareTitle(f), url });
      return;
    } catch (err) {
      // The person closed the sheet: nothing to say. Anything else falls back to copying.
      if (err instanceof DOMException && err.name === "AbortError") return;
    }
  }
  await copyLink(url);
}

/** "Copy share link" in the More menu (only offered once a link exists). */
export async function copyShareLink(f: FlightView) {
  const link = knownShareLink(f.id);
  if (!link) return;
  await copyLink(link.url);
}

/** "Turn off share link", with Undo. */
export async function turnOffFlightLink(f: FlightView, online: boolean) {
  const link = knownShareLink(f.id);
  if (!link) return;
  if (!online) {
    showToast("Turning off a link needs a connection");
    return;
  }
  await turnOff({ linkId: link.linkId, flightId: f.id });
}

/** Shared by the More menu and Settings › Share links: toast "Link turned off." + Undo. */
export async function turnOff(link: { linkId: string; flightId: string }) {
  try {
    await turnOffShareLink(link);
  } catch (err) {
    if (err instanceof ApiError && err.offline) showToast("Turning off a link needs a connection");
    else showToast("Couldn't turn it off. Try again.");
    return;
  }
  showToast("Link turned off.", {
    label: "Undo",
    run: () => {
      restoreShareLink(link).catch(() =>
        showToast("Couldn't bring the link back. Share the flight again to make a new one."),
      );
    },
  });
}
