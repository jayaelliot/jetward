import { useEffect } from "preact/hooks";
import { createObservable, useObservableValue } from "../lib/observable.ts";
import { api } from "./api.ts";
import { onSignOut } from "./sign-out.ts";
import { getState } from "./store.ts";

/**
 * Share links, in memory only: making, copying or turning off a link
 * needs a connection, and the server owns them. Not part of the sync feed or `FlightView`: the
 * detail asks `GET /api/flights/:id/share-link` and Settings asks `GET /api/share-links`.
 */
export interface ShareLink {
  url: string;
  linkId: string;
}

/** One row of Settings › Share links. */
export interface ShareLinkRow {
  linkId: string;
  flightId: string;
  label: string;
  origin: string;
  dest: string;
  originTz: string;
  destTz: string;
  /** Best departure (epoch s). */
  dep: number | null;
  /** When the link ends (epoch s); null until the flight has landed. */
  endsAt: number | null;
  url: string;
}

const changes = createObservable();
/** flight id → its live link, or null when none; absent = not asked yet. */
const byFlight = new Map<string, ShareLink | null>();
let list: ShareLinkRow[] | null = null;

onSignOut(() => {
  byFlight.clear();
  list = null;
  changes.emit();
});

const noteChanged = () => changes.emit();

/** The flight's link: a link, null for none, undefined until the server has answered. */
export function useFlightShareLink(
  flightId: string,
  enabled: boolean,
): ShareLink | null | undefined {
  const value = useObservableValue(changes, () => byFlight.get(flightId));
  useEffect(() => {
    if (!enabled || byFlight.has(flightId) || !getState().online) return;
    let alive = true;
    api<{ shareLink: ShareLink | null }>(`/api/flights/${encodeURIComponent(flightId)}/share-link`)
      .then((r) => {
        if (alive && !byFlight.has(flightId)) {
          byFlight.set(flightId, r.shareLink);
          noteChanged();
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [flightId, enabled]);
  return value;
}

/** The link as known now, without asking. */
export const knownShareLink = (flightId: string) => byFlight.get(flightId);

/** Makes the link, or returns the one that exists (the same URL every time). Throws ApiError. */
export async function ensureShareLink(flightId: string): Promise<ShareLink> {
  const known = byFlight.get(flightId);
  if (known) return known;
  const made = await api<ShareLink>(`/api/flights/${encodeURIComponent(flightId)}/share-link`, {
    body: {},
  });
  byFlight.set(flightId, made);
  list = null;
  noteChanged();
  return made;
}

/** Turns a link off. */
export async function turnOffShareLink(link: { linkId: string; flightId: string }) {
  await api(`/api/share-links/${encodeURIComponent(link.linkId)}`, { method: "DELETE" });
  byFlight.set(link.flightId, null);
  list = list?.filter((l) => l.linkId !== link.linkId) ?? null;
  noteChanged();
}

/** Undo for "Turn off": the same link comes back (the server allows 10 minutes). */
export async function restoreShareLink(link: { linkId: string; flightId: string }) {
  const back = await api<ShareLink>(`/api/share-links/${encodeURIComponent(link.linkId)}/restore`, {
    body: {},
  });
  byFlight.set(link.flightId, back);
  list = null;
  noteChanged();
  return back;
}

export interface ShareLinkList {
  links: ShareLinkRow[] | null;
  /** The last load failed (offline or the server said no). */
  failed: boolean;
  reload: () => void;
}

let failed = false;

async function loadList() {
  try {
    const r = await api<{ links: ShareLinkRow[] }>("/api/share-links");
    list = r.links;
    failed = false;
    for (const l of r.links) byFlight.set(l.flightId, { url: l.url, linkId: l.linkId });
  } catch {
    failed = true;
  }
  noteChanged();
}

/** Settings › Share links: loads on mount, follows turn-off and Undo. */
export function useShareLinkList(): ShareLinkList {
  const state = useObservableValue(changes, () => ({ links: list, failed }), true);
  useEffect(() => {
    if (list === null) void loadList();
  }, [state.links]);
  return { ...state, reload: () => void loadList() };
}
