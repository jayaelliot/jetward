import { MAX_PASSPORTS } from "@jetward/core";
import { useEffect, useState } from "preact/hooks";
import { createObservable, useSubscription } from "../lib/observable.ts";
import { ApiError, api } from "./api.ts";
import { getMeta, setMeta } from "./db.ts";
import { getState, selectOnline, useStore } from "./store.ts";

/**
 * My passports: ISO alpha-2 codes, first added first, at most three. The server
 * owns them (GET/PUT /api/me/passports, and `passports` in GET /api/me); this module keeps a copy
 * in memory and in IndexedDB so the Where screen and the flight page work offline. Private: it is
 * only ever read for the signed-in user and never put in any payload others can read.
 */
const META_KEY = "passports";

export type SetPassportsResult = "ok" | "offline" | "too_many_passports" | "bad_country" | "error";

let passports: string[] = [];
let ready = false;
/** True once the server has said what the list is: a late cache read must not overwrite it. */
let fromServer = false;
let loading: Promise<void> | null = null;
const changes = createObservable();
const emit = () => changes.emit();

export const getPassports = (): readonly string[] => passports;
export const passportsReady = (): boolean => ready;

/** Normalises like the server: uppercase, de-duplicated, first occurrence wins. */
function dedupe(list: readonly unknown[]): string[] {
  const out: string[] = [];
  for (const v of list) {
    if (typeof v !== "string") continue;
    const code = v.trim().toUpperCase();
    if (/^[A-Z]{2}$/.test(code) && !out.includes(code)) out.push(code);
  }
  return out;
}

/** The list as the server stores it: normalised, at most MAX_PASSPORTS. */
const cleanPassports = (list: readonly unknown[]): string[] => dedupe(list).slice(0, MAX_PASSPORTS);

/** Reads the on-device copy once. Safe to call from every hook mount. */
export function loadCachedPassports(): Promise<void> {
  loading ??= (async () => {
    try {
      const cached = await getMeta<string[] | null>(META_KEY, null);
      if (!fromServer && Array.isArray(cached)) passports = cleanPassports(cached);
    } catch {
      // No IndexedDB (private mode): start empty and wait for the server.
    }
    ready = true;
    emit();
  })();
  return loading;
}

/** The server's answer (from /api/me or a PUT): becomes the truth and is cached. */
export function adoptPassports(list: readonly unknown[]) {
  const next = cleanPassports(list);
  fromServer = true;
  ready = true;
  passports = next;
  void setMeta(META_KEY, next).catch(() => {});
  emit();
}

/** Sign-out or account switch: forget everything (the IndexedDB meta store is wiped separately). */
export function resetPassports() {
  passports = [];
  ready = false;
  fromServer = false;
  loading = null;
  emit();
}

/**
 * Bumped when an edit is queued and again when it finishes. `refreshMe` reads it before its GET
 * and drops the answer's passports if it moved: that answer may predate the edit.
 */
let writeEpoch = 0;
export const passportsWriteEpoch = (): number => writeEpoch;

/** Edits run one after another, so two quick ones both land, each on the latest list. */
let queue: Promise<unknown> = Promise.resolve();

export type PassportsUpdate =
  | readonly string[]
  | ((current: readonly string[]) => readonly string[]);

/**
 * Replaces the whole list on the server. Pass the new list, or a function that turns the current
 * list into it (read when this edit's turn comes). Offline never reaches the network.
 */
export function setPassports(update: PassportsUpdate): Promise<SetPassportsResult> {
  writeEpoch++;
  const run = queue.then(() => putPassports(update));
  queue = run.catch(() => {});
  return run;
}

async function putPassports(update: PassportsUpdate): Promise<SetPassportsResult> {
  try {
    const next = dedupe(typeof update === "function" ? update(passports) : update);
    if (next.length > MAX_PASSPORTS) return "too_many_passports";
    if (!getState().online) return "offline";
    try {
      const res = await api<{ countries?: string[] }>("/api/me/passports", {
        method: "PUT",
        body: { countries: next },
      });
      adoptPassports(res.countries ?? next);
      return "ok";
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.offline) return "offline";
        if (err.code === "too_many_passports" || err.code === "bad_country") return err.code;
      }
      return "error";
    }
  } finally {
    writeEpoch++;
  }
}

export interface PassportsHook {
  passports: readonly string[];
  /** False until the on-device copy (or the server) has answered. */
  ready: boolean;
  set: (update: PassportsUpdate) => Promise<SetPassportsResult>;
  online: boolean;
}

export function usePassports(): PassportsHook {
  const online = useStore(selectOnline);
  const [, bump] = useState(0);
  // No initial call: the cached read below answers through emit.
  useSubscription(changes, () => bump((n) => n + 1), false);
  useEffect(() => {
    void loadCachedPassports();
  }, []);
  return { passports, ready, set: setPassports, online };
}
