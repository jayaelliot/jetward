import type { BookingField, FlightView } from "@jetward/core";
import { ApiError, api } from "./api.ts";
import { idb, type OutboxItem } from "./db.ts";
import { refreshFromCache } from "./sync.ts";

/**
 * Offline outbox (V4). Notes/seat edits, manual adds and removals are applied
 * to the local copy at once and queued; the queue is flushed in order before every sync.
 * - Last write wins per field: each edit carries its time; the server keeps the newest.
 * - Several queued edits of one flight merge into one item (newest value per field).
 * - A 4xx answer drops the item (it can never succeed); offline or 5xx stops the flush.
 * - The flush deletes an item only if it is still exactly what was sent: an edit merged in while
 *   the request was on the wire stays queued and goes out next (resending is harmless: per-field
 *   times decide).
 * - Edits of a manual flight that never reaches the server (undone, rejected) are dropped with it.
 * Adding a tracked flight (provider lookup) needs a connection and never goes through here.
 */

type Db = Awaited<ReturnType<typeof idb>>;

/** A temp id the flush already swapped for the server's id, else the id itself. */
async function resolveId(d: Db, id: string): Promise<string> {
  if (!id.startsWith("tmp-")) return id;
  const map = ((await d.get("meta", "tempIds")) ?? {}) as Record<string, string>;
  return map[id] ?? id;
}

export async function editBooking(
  requestedId: string,
  fields: Partial<Record<BookingField, string | null>>,
) {
  const d = await idb();
  // The detail screen may still hold the temp id of a manual add the flush has since swapped.
  const flightId = await resolveId(d, requestedId);
  const now = Date.now();
  const tx = d.transaction(["flights", "outbox"], "readwrite");
  const f = (await tx.objectStore("flights").get(flightId)) as FlightView | undefined;
  if (!f) {
    // Gone (removed, or a manual add that was undone or rejected): nothing to edit.
    await tx.done;
    return;
  }
  const times = { ...f.fieldTimes };
  for (const k of Object.keys(fields) as BookingField[]) times[k] = now;
  await tx.objectStore("flights").put({
    ...f,
    booking: { ...f.booking, ...fields },
    fieldTimes: times,
  });
  const box = tx.objectStore("outbox");
  let merged = false;
  for (const item of await box.getAll()) {
    if (item.kind === "patch" && item.flightId === flightId) {
      for (const [k, v] of Object.entries(fields)) {
        item.fields[k] = v ?? null;
        item.times[k] = now;
      }
      await box.put(item);
      merged = true;
      break;
    }
  }
  if (!merged) {
    const times: Record<string, number> = {};
    for (const k of Object.keys(fields)) times[k] = now;
    await box.add({
      kind: "patch",
      flightId,
      fields: fields as Record<string, string | null>,
      times,
    });
  }
  await tx.done;
  await refreshFromCache();
  void flushOutbox().then(refreshFromCache);
}

/** Queues a manual flight; shows at once with a temporary id. */
export async function addManual(body: Record<string, unknown>, preview: FlightView) {
  const d = await idb();
  const tempId = `tmp-${crypto.randomUUID()}`;
  const tx = d.transaction(["flights", "outbox"], "readwrite");
  await tx.objectStore("flights").put({ ...preview, id: tempId, etag: "local" });
  await tx.objectStore("outbox").add({ kind: "manual", tempId, body });
  await tx.done;
  await refreshFromCache();
  void flushOutbox().then(refreshFromCache);
  return tempId;
}

/** The slice of a read-write outbox store that dropEdits needs. */
interface OutboxStore {
  getAll(): Promise<OutboxItem[]>;
  delete(key: number): Promise<void>;
}

/** Drops the queued edits of one flight (it is going away). */
async function dropEdits(box: OutboxStore, flightId: string) {
  for (const item of await box.getAll()) {
    if (item.kind === "patch" && item.flightId === flightId && item.id != null) {
      await box.delete(item.id);
    }
  }
}

/** Removes a flight locally and queues the server call. */
export async function removeFlight(requestedId: string) {
  const d = await idb();
  // An undo right after a manual add may come after the flush swapped the temp id for the real one.
  const flightId = await resolveId(d, requestedId);
  const tx = d.transaction(["flights", "outbox"], "readwrite");
  await tx.objectStore("flights").delete(flightId);
  const box = tx.objectStore("outbox");
  if (flightId.startsWith("tmp-")) {
    // Never reached the server: just drop the queued add and its edits. If the add is on the
    // wire right now, send() sees the temp row gone and removes the new flight on the server.
    for (const item of (await box.getAll()) as OutboxItem[]) {
      if (item.kind === "manual" && item.tempId === flightId && item.id != null)
        await box.delete(item.id);
    }
    await dropEdits(box, flightId);
  } else {
    await box.add({ kind: "remove", flightId });
  }
  await tx.done;
  await refreshFromCache();
  void flushOutbox().then(refreshFromCache);
}

let flushing: Promise<void> | null = null;

const permanent = (err: unknown) =>
  err instanceof ApiError &&
  err.status >= 400 &&
  err.status < 500 &&
  err.status !== 401 &&
  err.status !== 429;

export function flushOutbox(): Promise<void> {
  flushing ??= (async () => {
    try {
      const d = await idb();
      // Re-read the head each time: sending a manual add re-points queued edits of its temp id.
      for (let guard = 0; guard < 500; guard++) {
        const item = ((await d.getAll("outbox", undefined, 1)) as OutboxItem[])[0];
        if (!item) break;
        try {
          await send(item);
        } catch (err) {
          if (!permanent(err)) return; // offline / server trouble / signed out: keep the rest, in order
          // Can never succeed (e.g. the flight was removed elsewhere): drop it.
          if (item.kind === "manual") await discardManual(d, item.tempId);
        }
        await deleteIfUnchanged(d, item);
      }
    } finally {
      flushing = null;
    }
  })();
  return flushing;
}

/** Deletes a sent item unless it changed meanwhile (an edit merged into it while in flight). */
async function deleteIfUnchanged(d: Db, item: OutboxItem) {
  if (item.id == null) return;
  const tx = d.transaction(["outbox"], "readwrite");
  const box = tx.objectStore("outbox");
  const stored = await box.get(item.id);
  if (stored && JSON.stringify(stored) === JSON.stringify(item)) await box.delete(item.id);
  await tx.done;
}

/** The server refused a manual add: its temp row and queued edits can never land either. */
async function discardManual(d: Db, tempId: string) {
  const tx = d.transaction(["flights", "outbox"], "readwrite");
  await tx.objectStore("flights").delete(tempId);
  await dropEdits(tx.objectStore("outbox"), tempId);
  await tx.done;
}

async function send(item: OutboxItem) {
  const d = await idb();
  if (item.kind === "patch") {
    // A manual add is always queued ahead of its edits, so a temp id here means its add is gone
    // (undone or rejected) unless it was swapped meanwhile: send to the real id or drop it.
    const flightId = await resolveId(d, item.flightId);
    if (flightId.startsWith("tmp-")) return;
    await api(`/api/flights/${flightId}`, {
      method: "PATCH",
      body: { fields: item.fields, times: item.times },
    });
  } else if (item.kind === "remove") {
    await api(`/api/flights/${item.flightId}`, { method: "DELETE" });
  } else {
    const res = await api<{ flight: FlightView }>("/api/flights/manual", { body: item.body });
    // Swap the temp row for the real one, and re-point queued edits of it.
    const tx = d.transaction(["flights", "outbox", "meta"], "readwrite");
    const temp = (await tx.objectStore("flights").get(item.tempId)) as FlightView | undefined;
    if (!temp) {
      // Undone while the add was in flight: the server has it now, so remove it there too.
      // Its edits (queued under the temp id) have nothing left to apply to.
      await dropEdits(tx.objectStore("outbox"), item.tempId);
      await tx.objectStore("outbox").add({ kind: "remove", flightId: res.flight.id });
      await tx.done;
      return;
    }
    await tx.objectStore("flights").delete(item.tempId);
    await tx.objectStore("flights").put({ ...res.flight, booking: temp.booking });
    // An Undo tapped after this point still finds the flight (see removeFlight).
    const ids = ((await tx.objectStore("meta").get("tempIds")) ?? {}) as Record<string, string>;
    await tx.objectStore("meta").put({ ...ids, [item.tempId]: res.flight.id }, "tempIds");
    for (const other of await tx.objectStore("outbox").getAll()) {
      if (other.kind === "patch" && other.flightId === item.tempId) {
        other.flightId = res.flight.id;
        await tx.objectStore("outbox").put(other);
      }
    }
    await tx.done;
  }
}
