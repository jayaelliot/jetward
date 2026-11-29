import type { FlightView } from "@jetward/core";
import { useEffect, useState } from "preact/hooks";
import { api } from "../data/api.ts";
import { removeFlight } from "../data/outbox.ts";
import { putFlight, syncNow } from "../data/sync.ts";
import { navigate } from "../lib/router.ts";
import { showToast } from "../lib/toast.ts";

/*
 * The flight page's actions: which modal is up, and the
 * calls behind them. The More menu and the pass's Edit button both open the same Edit booking
 * sheet; FlightModals renders whichever is open. Kept from the old FlightDetail page: role switch
 * (PATCH /api/flights/:id) and removal through the offline outbox.
 */

interface ModalState {
  /** Flight id whose Edit booking sheet is open. */
  edit: string | null;
  /** Flight id waiting for "Remove KL 897?". */
  remove: string | null;
}

let state: ModalState = { edit: null, remove: null };
const subs = new Set<() => void>();
const set = (next: ModalState) => {
  state = next;
  for (const s of subs) s();
};

export const openEditBooking = (id: string) => set({ edit: id, remove: null });
export const askRemove = (id: string) => set({ edit: null, remove: id });
export const closeFlightModal = () => set({ edit: null, remove: null });

export function useFlightModals(): ModalState {
  const [v, setV] = useState(state);
  useEffect(() => {
    const fn = () => setV(state);
    subs.add(fn);
    fn();
    return () => void subs.delete(fn);
  }, []);
  return v;
}

/** "I'm on this flight" / "I'm following it". Needs a connection (the server re-links). */
export async function setFlightRole(f: FlightView, role: FlightView["role"], online: boolean) {
  if (role === f.role) return;
  if (!online) {
    showToast("Changing this needs a connection.");
    return;
  }
  try {
    await api(`/api/flights/${f.id}`, { method: "PATCH", body: { fields: {}, role } });
    await syncNow();
    showToast(role === "traveller" ? "You're on this flight." : "You're following this flight.");
  } catch {
    showToast("Couldn't change that. Try again.");
  }
}

/**
 * "Follow this flight" on a friend's flight: your own follower row (the add-flight call), after
 * which it is your flight and the friend item disappears. Needs a connection.
 */
export async function followFriendFlight(f: FlightView, online: boolean) {
  if (!online) {
    showToast("Following needs a connection");
    return;
  }
  try {
    const res = await api<{ flight: FlightView }>("/api/flights", {
      body: { flightId: f.id, role: "follower" },
    });
    await putFlight(res.flight);
    void syncNow();
    showToast(`You're following ${f.label}.`);
    navigate(`/f/${encodeURIComponent(f.id)}`);
  } catch {
    showToast("Couldn't follow that flight. Try again.");
  }
}

/** Remove from the list (queued offline), then back to the flights. */
export async function removeFlightNow(f: FlightView) {
  closeFlightModal();
  navigate("/");
  try {
    await removeFlight(f.id);
    showToast(`Removed ${f.label}.`);
  } catch (err) {
    console.warn("removeFlight failed", err);
  }
}
