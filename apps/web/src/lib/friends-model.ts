import { alertLevelWord, type FriendAlertLevel } from "@jetward/core";
import { dateLabel } from "./format.ts";

/** Words and shapes for Settings › Friends. Pure, so they can be tested. */

export interface Friend {
  id: string;
  /** First name only. */
  name: string;
  sinceMs: number;
  /** Your row: they can see your flights (you decide). */
  theyCanSeeMe: boolean;
  /** Their row: the alert level you get for their flights (you decide). */
  alertLevel: FriendAlertLevel;
  /** Their row: you can see their flights (they decide). */
  canSee: boolean;
}

/** One open friend invite you made. */
export interface FriendInvite {
  id: string;
  url: string;
  /** Epoch seconds. */
  expiresAt: number;
}

/** The friend's initial, for the disc. */
export const initialOf = (name: string) => name.trim().charAt(0).toUpperCase() || "?";

/** The line under a friend in the list: "Sees your flights · Landed alerts". */
export function friendSub(f: Pick<Friend, "name" | "theyCanSeeMe" | "alertLevel">): string {
  const sees = f.theyCanSeeMe ? "Sees your flights" : `Hidden from ${f.name}`;
  return `${sees} · ${alertLevelWord(f.alertLevel)}`;
}

/** "Friends since Nov 2026". */
export function sinceLabel(sinceMs: number): string {
  const d = new Date(sinceMs);
  const when = d.toLocaleDateString("en-GB", { month: "short", year: "numeric" });
  return `Friends since ${when}`;
}

/** "Fri 20 Nov", on the device's calendar. */
export function expiryDay(epochSec: number): string {
  const d = new Date(epochSec * 1000);
  const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  return dateLabel(iso);
}

/** Name order for the list, matching the server's. */
export const byName = (a: Pick<Friend, "name" | "id">, b: Pick<Friend, "name" | "id">) =>
  a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) || a.id.localeCompare(b.id);

/** What the accept screen shows for a friend invite. */
export type AcceptState = "signed_out" | "ready" | "own" | "connected" | "success" | "expired";

/** Plain-words problem for a failed friend call; the caller adds nothing. */
export function friendsErrorText(code: string, offline: boolean): string {
  if (offline) return "Changing friends needs a connection";
  switch (code) {
    case "own_invite":
      return "This is your own invite. Send it to a friend.";
    case "invite_invalid":
      return "This invite has expired or was already used. Ask for a new one.";
    case "friend_invites_unavailable":
      return "Friend invites aren't set up yet.";
    default:
      return "Couldn't save that. Try again.";
  }
}
