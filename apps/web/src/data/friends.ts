import type { FriendAlertLevel } from "@jetward/core";
import { useEffect } from "preact/hooks";
import { byName, type Friend, type FriendInvite } from "../lib/friends-model.ts";
import { createObservable, useObservableValue } from "../lib/observable.ts";
import { api } from "./api.ts";
import { dropFriendFlights } from "./friend-flights.ts";
import { onSignOut } from "./sign-out.ts";
import { getState } from "./store.ts";

/**
 * Friends, in memory only, like share links: the server owns them and changing them
 * needs a connection. Friends' flights ride the normal sync feed, not this store. The list
 * is fetched when Settings › Friends opens.
 */
const changes = createObservable();
let friends: Friend[] | null = null;
let invites: FriendInvite[] = [];
let failed = false;

onSignOut(() => {
  friends = null;
  invites = [];
  failed = false;
  changes.emit();
});

const emit = () => changes.emit();

async function load() {
  try {
    const [f, i] = await Promise.all([
      api<{ friends: Friend[] }>("/api/friends"),
      api<{ invites: FriendInvite[] }>("/api/friend-invites"),
    ]);
    friends = f.friends;
    invites = i.invites;
    failed = false;
  } catch {
    failed = true;
  }
  emit();
}

export interface FriendsState {
  friends: Friend[] | null;
  invites: FriendInvite[];
  /** The last load failed (offline or the server said no). */
  failed: boolean;
  reload: () => void;
}

/** Loads on mount (and again on every visit, so a new connection shows), follows every change. */
export function useFriends(): FriendsState {
  const state = useObservableValue(changes, () => ({ friends, invites, failed }), true);
  useEffect(() => {
    void load();
  }, []);
  return { ...state, reload: () => void load() };
}

/** The friend count for the Settings row, once known (undefined until the list has loaded). */
export function useFriendCount(): number | undefined {
  const known = useObservableValue(changes, () => friends?.length, true);
  useEffect(() => {
    if (friends === null) void load();
  }, []);
  return known;
}

/** How many friends can see your flights (the "Shared with N friends" line), once known. */
export function useSharedWithCount(enabled: boolean): number | undefined {
  const known = useObservableValue(
    changes,
    () => friends?.filter((f) => f.theyCanSeeMe).length,
    true,
  );
  useEffect(() => {
    if (enabled && friends === null && getState().online) void load();
  }, [enabled]);
  return known;
}

function replace(next: Friend) {
  friends = (friends ?? []).map((f) => (f.id === next.id ? next : f)).sort(byName);
  emit();
}

/**
 * Saves at once: shows the change, asks the server, and puts the old value back (and rethrows)
 * if it fails. `canSeeMe` is yours as the traveller; `alertLevel` is yours as the receiver.
 */
export async function updateFriend(
  friend: Friend,
  patch: { canSeeMe?: boolean; alertLevel?: FriendAlertLevel },
) {
  const before = (friends ?? []).find((f) => f.id === friend.id) ?? friend;
  replace({
    ...before,
    ...(patch.canSeeMe !== undefined ? { theyCanSeeMe: patch.canSeeMe } : {}),
    ...(patch.alertLevel !== undefined ? { alertLevel: patch.alertLevel } : {}),
  });
  try {
    const saved = await api<Friend>(`/api/friends/${encodeURIComponent(friend.id)}`, {
      method: "PATCH",
      body: patch,
    });
    if (saved) replace(saved);
  } catch (err) {
    replace(before);
    throw err;
  }
}

/** Removes the friendship on both sides (no notice to them). */
export async function removeFriend(friend: Friend) {
  await api(`/api/friends/${encodeURIComponent(friend.id)}`, { method: "DELETE" });
  friends = (friends ?? []).filter((f) => f.id !== friend.id);
  emit();
  void dropFriendFlights(friend.id);
}

/** Opening the invite sheet: your open invite, or a new one. */
export async function openFriendInvite(): Promise<FriendInvite> {
  const inv = await api<FriendInvite>("/api/friend-invites", { body: {} });
  if (!invites.some((i) => i.id === inv.id)) invites = [inv, ...invites];
  emit();
  return inv;
}

/** Cancels an open invite (the toast offers Undo). */
export async function cancelFriendInvite(inv: FriendInvite) {
  await api(`/api/friend-invites/${encodeURIComponent(inv.id)}`, { method: "DELETE" });
  invites = invites.filter((i) => i.id !== inv.id);
  emit();
}

/** Undo for cancel: the same link comes back (the server allows 10 minutes). */
export async function restoreFriendInvite(inv: FriendInvite) {
  const back = await api<FriendInvite>(
    `/api/friend-invites/${encodeURIComponent(inv.id)}/restore`,
    {
      body: {},
    },
  );
  invites = [back, ...invites.filter((i) => i.id !== back.id)];
  emit();
  return back;
}

/** The accept screen's view of a friend invite (see `GET /api/invite/:token`). */
export interface FriendPreview {
  firstName: string;
  state: "ready" | "own" | "connected";
}

/** Connects you to the inviter. Safe to repeat: `already` is true when you were connected. */
export async function connectWithInvite(token: string) {
  const r = await api<{ ok: true; already: boolean; firstName: string }>(
    `/api/invite/${encodeURIComponent(token)}/connect`,
    { body: {} },
  );
  friends = null;
  emit();
  return r;
}
