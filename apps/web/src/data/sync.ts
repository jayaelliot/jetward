import {
  type AlertEntry,
  bestTime,
  type FlightView,
  flightPhase,
  isAirborne,
  type SyncResponse,
} from "@jetward/core";
import { ApiError, api } from "./api.ts";
import { getMe } from "./auth.ts";
import { clearAll, getMeta, idb, setMeta } from "./db.ts";
import { flushOutbox } from "./outbox.ts";
import { getState, setState } from "./store.ts";

/**
 * Sync client: pull on open, on `visibilitychange` (visible) and `online`;
 * a foreground poll every 45 s only while a flight is within 3 h of departure or airborne.
 * No WebSocket. The server answers 304 when nothing changed, so the poll is cheap.
 */
const FOREGROUND_POLL_MS = 45_000;
/** Retry while edits wait or the server is unreachable although the browser says it's online
 * (captive portals, flaky in-flight Wi-Fi: no `online` event will come). */
const RETRY_MS = 30_000;
const ACTIVE_WINDOW_S = 3 * 3600;

let running: Promise<void> | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
/** Bumped whenever the store is wiped for another account; a sync started before discards its answer. */
let generation = 0;
/** The account this page has checked against the server (meta "uid" holds the store's owner). */
let confirmedUid: string | null = null;

/**
 * Ties the on-device store to one account. When the server's user isn't the one the
 * store belongs to, everything cached (flights with booking details, alerts, the sync cursor,
 * the outbox) is wiped before anything is shown or sent. Returns true when it wiped.
 */
export async function bindUser(userId: string): Promise<boolean> {
  confirmedUid = userId;
  if ((await getMeta<string | null>("uid", null)) === userId) return false;
  generation++;
  await clearAll();
  await setMeta("uid", userId);
  setState({ flights: [], alerts: [], lastSyncAt: null, pending: 0 });
  return true;
}

/** Asks the server who is signed in and binds the store to them. */
export async function confirmUser(): Promise<boolean> {
  const me = await getMe();
  return bindUser(me.id);
}

const sortFlights = (fs: FlightView[]) =>
  [...fs].sort(
    (a, b) => (bestTime(a.state.times.gateDep) ?? 0) - (bestTime(b.state.times.gateDep) ?? 0),
  );

/** Loads the cached state from IndexedDB (instant first paint, works offline). */
async function loadCache() {
  const d = await idb();
  const [flights, alerts, lastSyncAt, pending] = await Promise.all([
    d.getAll("flights"),
    d.getAll("alerts"),
    getMeta<number | null>("lastSyncAt", null),
    d.count("outbox"),
  ]);
  setState({
    flights: sortFlights(flights),
    alerts: alerts.sort((a, b) => b.id - a.id),
    lastSyncAt,
    pending,
  });
}

/** Writes the in-memory flight list back from IDB after a local change (outbox). */
export async function refreshFromCache() {
  const d = await idb();
  setState({ flights: sortFlights(await d.getAll("flights")), pending: await d.count("outbox") });
}

/**
 * Stores one flight the server just returned (Check now). Its check times change without a new
 * revision, so the next sync wouldn't carry them and the freshness line would stay stale.
 */
export async function putFlight(view: FlightView) {
  const d = await idb();
  await d.put("flights", view);
  setState({ flights: sortFlights(await d.getAll("flights")) });
}

async function apply(res: SyncResponse) {
  const d = await idb();
  const tx = d.transaction(["flights", "alerts", "meta"], "readwrite");
  const fl = tx.objectStore("flights");
  const al = tx.objectStore("alerts");
  if (res.full) {
    // Keep local temp rows (manual flights waiting in the outbox).
    for (const k of await fl.getAllKeys()) if (!String(k).startsWith("tmp-")) await fl.delete(k);
    await al.clear();
  }
  for (const f of res.flights) await fl.put(f);
  for (const id of res.removed) await fl.delete(id);
  for (const a of res.alerts) await al.put(a);
  const alertAfter = Math.max(
    ((await tx.objectStore("meta").get("alertAfter")) as number | undefined) ?? 0,
    ...res.alerts.map((a) => a.id),
  );
  await tx.objectStore("meta").put(res.cursor, "cursor");
  await tx.objectStore("meta").put(alertAfter, "alertAfter");
  await tx.objectStore("meta").put(Date.now(), "lastSyncAt");
  await tx.done;
  const [flights, alerts] = await Promise.all([d.getAll("flights"), d.getAll("alerts")]);
  setState({
    flights: sortFlights(flights),
    alerts: (alerts as AlertEntry[]).sort((a, b) => b.id - a.id).slice(0, 500),
    lastSyncAt: Date.now(),
  });
}

/** One sync round: flush the outbox, then pull changes. Concurrent calls share one run. */
export function syncNow(): Promise<void> {
  running ??= (async () => {
    setState({ syncing: true });
    let gen = generation;
    try {
      // Never flush one account's edits with another's session, or keep its cached flights
      // because the (global) cursor happens to match: check who is signed in once per page,
      // and again if another tab rebound the store.
      if (confirmedUid == null || confirmedUid !== (await getMeta<string | null>("uid", null))) {
        await confirmUser();
      }
      gen = generation;
      await flushOutbox();
      const cursor = await getMeta<number>("cursor", 0);
      const alertAfter = await getMeta<number>("alertAfter", 0);
      const res = await api<SyncResponse | null>(
        `/api/sync?cursor=${cursor}&alertAfter=${alertAfter}`,
        {
          headers: cursor ? { "If-None-Match": `"${cursor}"` } : {},
        },
      );
      if (gen !== generation) return; // wiped for another account meanwhile: the rerun below
      if (res) await apply(res);
      else {
        await setMeta("lastSyncAt", Date.now());
        setState({ lastSyncAt: Date.now() });
      }
      setState({ online: true, auth: "signed_in", error: null });
    } catch (err) {
      if (err instanceof ApiError && err.offline) setState({ online: false });
      else if (err instanceof ApiError && err.status === 401) setState({ auth: "signed_out" });
      else setState({ error: err instanceof Error ? err.message : String(err) });
    } finally {
      // The flush may have sent some or all edits: "N edits waiting" and the retry use this.
      const pending = await idb()
        .then((d) => d.count("outbox"))
        .catch(() => getState().pending);
      setState({ syncing: false, pending });
      running = null;
      if (gen !== generation) queueMicrotask(() => void syncNow());
      else schedule();
    }
  })();
  return running;
}

/** Foreground polling only while something is happening. */
function needsForegroundPoll(now = Date.now() / 1000): boolean {
  return getState().flights.some((f) => {
    if (f.manual) return false;
    const p = flightPhase({ status: f.state.status, times: f.state.times }, now).phase;
    if (isAirborne(p)) return true;
    const dep = bestTime(f.state.times.gateDep);
    return dep != null && dep - now <= ACTIVE_WINDOW_S && dep - now > -1800;
  });
}

function schedule() {
  if (timer) clearTimeout(timer);
  timer = null;
  if (document.visibilityState !== "visible") return;
  const { online, pending } = getState();
  if (pending > 0 || !online) timer = setTimeout(() => void syncNow(), RETRY_MS);
  else if (needsForegroundPoll()) timer = setTimeout(() => void syncNow(), FOREGROUND_POLL_MS);
}

/** Cache first for an instant paint, then the network; an unreadable cache must not stop the sync. */
export function bootSync(): Promise<void> {
  return loadCache()
    .catch(() => {
      // IndexedDB unavailable or failed: carry on with the network.
    })
    .then(() => syncNow());
}

/** Call once at startup. */
export function startSync() {
  void bootSync();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void syncNow();
    else schedule();
  });
  addEventListener("online", () => {
    setState({ online: true });
    void syncNow();
  });
  addEventListener("offline", () => setState({ online: false }));
}
