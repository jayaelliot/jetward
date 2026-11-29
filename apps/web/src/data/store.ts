import type { AlertEntry, FlightView } from "@jetward/core";
import { createObservable, useObservableValue } from "../lib/observable.ts";

/** Tiny observable store: the UI reads from memory; sync and the outbox write through to IDB. */
export interface AppState {
  flights: FlightView[];
  alerts: AlertEntry[];
  /** Epoch ms of the last successful sync ("as of HH:MM" offline). */
  lastSyncAt: number | null;
  syncing: boolean;
  online: boolean;
  /** Edits waiting in the outbox. */
  pending: number;
  /** "signed_out" when the session is gone; the shell shows sign-in. */
  auth: "unknown" | "signed_in" | "signed_out";
  /** Set when sync failed for a reason other than being offline. */
  error: string | null;
}

let state: AppState = {
  flights: [],
  alerts: [],
  lastSyncAt: null,
  syncing: false,
  online: typeof navigator === "undefined" ? true : navigator.onLine,
  pending: 0,
  auth: "unknown",
  error: null,
};
const changes = createObservable();

export const getState = () => state;

export function setState(patch: Partial<AppState>) {
  state = { ...state, ...patch };
  changes.emit();
}

export const subscribe = (fn: () => void) => changes.subscribe(fn);

/** Re-renders when the selected slice changes (shallow by reference). */
export function useStore<T>(select: (s: AppState) => T): T {
  return useObservableValue(changes, () => select(state));
}

export const selectFlights = (s: AppState) => s.flights;
export const selectAlerts = (s: AppState) => s.alerts;
export const selectLastSyncAt = (s: AppState) => s.lastSyncAt;
export const selectSyncing = (s: AppState) => s.syncing;
export const selectOnline = (s: AppState) => s.online;
export const selectPending = (s: AppState) => s.pending;
export const selectAuth = (s: AppState) => s.auth;
export const selectError = (s: AppState) => s.error;
