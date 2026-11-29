import type { FriendAlertLevel, FriendFlight } from "@jetward/core";
import { useEffect } from "preact/hooks";
import { createObservable, useObservableValue } from "../lib/observable.ts";
import { ApiError, api } from "./api.ts";
import { getMeta, setMeta } from "./db.ts";
import { onSignOut } from "./sign-out.ts";
import { getState } from "./store.ts";

/**
 * Friends' flights. `GET /api/friend-flights` is fetched when the Flights screen
 * opens, when the tab comes back to the front and every minute while it is showing. The last
 * answer is kept in the on-device store (`meta`), so the list still shows them offline; the sign-out
 * wipe (`clearAll`) takes it with everything else. Not part of the sync feed or the outbox: it is
 * read-only data that belongs to other people.
 */
const KEY = "friendFlights";
/** How often the open Flights screen asks again. */
const POLL_MS = 60_000;

interface Cached {
  items: FriendFlight[];
  /** When the server last answered (epoch ms). */
  at: number;
}

const changes = createObservable();
let items: FriendFlight[] = [];
let loadedFrom: "none" | "cache" | "server" = "none";
let inFlight: Promise<void> | null = null;
/** Single flights opened by id (a push, the alert log) that the list doesn't hold. */
const single = new Map<string, FriendFlight | null>();
const asking = new Set<string>();

onSignOut(() => {
  items = [];
  loadedFrom = "none";
  inFlight = null;
  single.clear();
  changes.emit();
});

/** The current list (no copy: treat it as read-only). */
export const getFriendFlights = (): readonly FriendFlight[] => items;

/** Fills the list from the on-device copy, unless the server has already answered. */
export async function loadCachedFriendFlights(): Promise<void> {
  if (loadedFrom !== "none") return;
  try {
    const cached = await getMeta<Cached | null>(KEY, null);
    if (loadedFrom === "none" && cached && Array.isArray(cached.items)) {
      items = cached.items;
      loadedFrom = "cache";
      changes.emit();
    }
  } catch {
    // No cache: the list stays empty until the server answers.
  }
}

/** A removed friend's flights leave the list (and the on-device copy) at once. */
export async function dropFriendFlights(friendId: string): Promise<void> {
  items = items.filter((i) => i.friendId !== friendId);
  for (const k of [...single.keys()]) if (k.startsWith(`${friendId}/`)) single.delete(k);
  changes.emit();
  try {
    await setMeta(KEY, { items, at: Date.now() } satisfies Cached);
  } catch {
    // The copy is a nicety.
  }
}

/** Asks the server (when online) and keeps the answer; a failure keeps what is there. */
export function refreshFriendFlights(): Promise<void> {
  if (!getState().online) return Promise.resolve();
  if (inFlight) return inFlight;
  const run = api<{ flights: FriendFlight[] }>("/api/friend-flights")
    .then(async (r) => {
      items = r.flights;
      loadedFrom = "server";
      changes.emit();
      try {
        await setMeta(KEY, { items, at: Date.now() } satisfies Cached);
      } catch {
        // The copy is a nicety.
      }
    })
    .catch(() => {})
    .finally(() => {
      if (inFlight === run) inFlight = null;
    });
  inFlight = run;
  return run;
}

/**
 * Keeps the list fresh while the Flights screen is mounted: cache first, then the server at once,
 * on every return to the front and every minute while the page is visible.
 */
export function useFriendFlightsSync(): void {
  useEffect(() => {
    void loadCachedFriendFlights().then(() => refreshFriendFlights());
    const visible = () => document.visibilityState === "visible";
    const onShow = () => {
      if (visible()) void refreshFriendFlights();
    };
    const timer = setInterval(onShow, POLL_MS);
    document.addEventListener("visibilitychange", onShow);
    window.addEventListener("online", onShow);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onShow);
      window.removeEventListener("online", onShow);
    };
  }, []);
}

/** The list, following every change. */
export function useFriendFlights(): readonly FriendFlight[] {
  return useObservableValue(changes, getFriendFlights, true);
}

const singleKey = (friendId: string, flightId: string) => `${friendId}/${flightId}`;

/** What `useFriendFlight` knows: the item, `null` when the server said no, undefined to wait. */
function lookup(friendId: string, flightId: string): FriendFlight | null | undefined {
  const listed = items.find((i) => i.friendId === friendId && i.flightId === flightId);
  return listed ?? single.get(singleKey(friendId, flightId));
}

/**
 * One friend's flight for its detail page: from the list when it is there, else asked for by id
 * (opened from a push or the alert log up to 7 days after landing). `null` once the server says
 * it can't be seen (hidden, removed, not a friend), `undefined` while waiting or offline.
 */
export function useFriendFlight(
  friendId: string,
  flightId: string,
): FriendFlight | null | undefined {
  const value = useObservableValue(changes, () => lookup(friendId, flightId), true);
  useEffect(() => {
    const k = singleKey(friendId, flightId);
    if (!friendId || value !== undefined || asking.has(k) || !getState().online) return;
    asking.add(k);
    api<FriendFlight>(
      `/api/friend-flights/${encodeURIComponent(friendId)}/${encodeURIComponent(flightId)}`,
    )
      .then((r) => {
        single.set(k, r);
        changes.emit();
      })
      .catch((err: unknown) => {
        // Only a "no" from the server is an answer; being offline just waits.
        if (err instanceof ApiError && err.status === 404) {
          single.set(k, null);
          changes.emit();
        }
      })
      .finally(() => asking.delete(k));
  }, [friendId, flightId, value]);
  return value;
}

/* ---- The traveller's side: "Hide from friends" ---- */

/** flight id → hidden from friends; absent = not asked yet. In memory, needs a connection. */
const hiddenBy = new Map<string, boolean>();

onSignOut(() => hiddenBy.clear());

/** Whether your flight is hidden from friends: undefined until the server has answered. */
export function useFlightHidden(flightId: string, enabled: boolean): boolean | undefined {
  const value = useObservableValue(changes, () => hiddenBy.get(flightId), true);
  useEffect(() => {
    if (!enabled || hiddenBy.has(flightId) || !getState().online) return;
    let alive = true;
    api<{ hidden: boolean }>(`/api/flights/${encodeURIComponent(flightId)}/share`)
      .then((r) => {
        if (alive && !hiddenBy.has(flightId)) {
          hiddenBy.set(flightId, r.hidden);
          changes.emit();
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [flightId, enabled]);
  return value;
}

/** Hides the flight from friends, or shows it again. Throws ApiError (offline too). */
export async function setFlightHidden(flightId: string, hidden: boolean): Promise<void> {
  await api(`/api/flights/${encodeURIComponent(flightId)}/share`, {
    method: "PUT",
    body: { hidden },
  });
  hiddenBy.set(flightId, hidden);
  changes.emit();
}

/**
 * My level for one friend's flight (`null` = the friend's default). Needs a connection. The list
 * is updated at once, so the row and the sheet show it; a failure leaves it as it was and throws.
 */
export async function setFriendFlightLevel(
  item: Pick<FriendFlight, "friendId" | "flightId">,
  level: FriendAlertLevel | null,
): Promise<void> {
  await api(
    `/api/friend-flights/${encodeURIComponent(item.friendId)}/${encodeURIComponent(item.flightId)}/alert`,
    { method: "PUT", body: { level } },
  );
  const patch = (i: FriendFlight): FriendFlight =>
    i.friendId === item.friendId && i.flightId === item.flightId ? { ...i, myLevel: level } : i;
  items = items.map(patch);
  for (const [k, v] of single) if (v) single.set(k, patch(v));
  changes.emit();
  try {
    await setMeta(KEY, { items, at: Date.now() } satisfies Cached);
  } catch {
    // The copy is a nicety.
  }
}
