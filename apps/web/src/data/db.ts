import type { AlertEntry, FlightView } from "@jetward/core";
import { type DBSchema, type IDBPDatabase, openDB } from "idb";

/**
 * On-device store (ADR 0008). Everything the app shows offline lives here: the user's
 * flights, the alert log, the sync cursor and the outbox of edits made offline.
 */
export type OutboxItem =
  | {
      id?: number;
      kind: "patch";
      flightId: string;
      fields: Record<string, string | null>;
      /** Edit time per field, epoch ms (last write wins per field). */
      times: Record<string, number>;
    }
  | { id?: number; kind: "manual"; tempId: string; body: Record<string, unknown> }
  | { id?: number; kind: "remove"; flightId: string };

interface Schema extends DBSchema {
  flights: { key: string; value: FlightView };
  alerts: { key: number; value: AlertEntry };
  meta: { key: string; value: unknown };
  outbox: { key: number; value: OutboxItem };
}

let dbp: Promise<IDBPDatabase<Schema>> | null = null;

export function idb(): Promise<IDBPDatabase<Schema>> {
  if (!dbp) {
    const opening = openDB<Schema>("jetward", 1, {
      upgrade(d) {
        d.createObjectStore("flights", { keyPath: "id" });
        d.createObjectStore("alerts", { keyPath: "id" });
        d.createObjectStore("meta");
        d.createObjectStore("outbox", { keyPath: "id", autoIncrement: true });
      },
    });
    dbp = opening;
    // A failed open must not be cached for the life of the page: forget it so the next call retries.
    opening.catch(() => {
      if (dbp === opening) dbp = null;
    });
  }
  return dbp;
}

export async function getMeta<T>(key: string, fallback: T): Promise<T> {
  const v = await (await idb()).get("meta", key);
  return v === undefined ? fallback : (v as T);
}

export async function setMeta(key: string, value: unknown) {
  await (await idb()).put("meta", value, key);
}

/** Wipes everything (sign-out, account switch). */
export async function clearAll() {
  const d = await idb();
  const tx = d.transaction(["flights", "alerts", "meta", "outbox"], "readwrite");
  await Promise.all([
    tx.objectStore("flights").clear(),
    tx.objectStore("alerts").clear(),
    tx.objectStore("meta").clear(),
    tx.objectStore("outbox").clear(),
    tx.done,
  ]);
}
