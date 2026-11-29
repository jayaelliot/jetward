import {
  CONFIG,
  type FlightView,
  isAirborne,
  type LiveFix,
  type LiveResponse,
  withLive,
} from "@jetward/core";
import { useEffect, useRef, useState } from "preact/hooks";
import { inboundInAir } from "../flights/inbound-plane.ts";
import { phaseOf } from "../lib/describe.ts";
import { createObservable } from "../lib/observable.ts";
import { ApiError, api } from "./api.ts";
import { onSignOut } from "./sign-out.ts";
import { getState } from "./store.ts";

/**
 * The live loop of the open flight. While a flight's detail sheet is open
 * (own or a friend's), the tab is in front, the device is online and the plane is in the air (or
 * the aircraft that will fly it is, before take-off), it asks `GET /api/live/:id` every 15 s. The
 * fixes go into a session store (not saved on the device); `withLive` (core) merges them into the
 * flight view that the sheet and the map are drawn from.
 *
 * - On a `paused` answer it waits `retryAfterSec` (at least 30 s); a failed request waits 30 s.
 * - 10 minutes without a pointer, wheel, key or touch event: state "idle", no requests until any
 *   input or `resumeLive`. The tab coming back to the front counts as the user coming back.
 * - Hidden, offline or no longer in the air: the loop stops ("off"); it starts again by itself.
 */

export type LiveState =
  | "live"
  | "idle"
  | "paused-budget"
  | "paused-rate"
  | "error"
  | "none"
  | "off";

export interface LiveEntry {
  state: LiveState;
  /** Oldest first, deduped by `at`, at most `MAX_FIXES`. */
  fixes: LiveFix[];
  /** When the server last answered (epoch ms), or null. */
  fetchedAt: number | null;
}

const MAX_FIXES = 400;
/** A failed request, and the shortest pause the server can ask for. */
const MIN_PAUSE_MS = 30_000;
/** Not eligible yet (on the ground, say): look again this often while the sheet is open. */
const RECHECK_MS = 30_000;

const OFF: LiveEntry = { state: "off", fixes: [], fetchedAt: null };

/** Is the plane in the air, or (before take-off) is the aircraft that will fly it? Pure. `now`: epoch s. */
export function liveEligible(f: FlightView, now: number): boolean {
  if (f.manual) return false;
  if (isAirborne(phaseOf(f, now).phase)) return true;
  return inboundInAir(f, now);
}

/** Adds fixes, newest wins on the same `at`, sorted, capped at the newest `MAX_FIXES`. */
export function addFixes(have: readonly LiveFix[], add: readonly LiveFix[]): LiveFix[] {
  const byAt = new Map<number, LiveFix>();
  for (const x of [...have, ...add]) byAt.set(x.at, x);
  const all = [...byAt.values()].sort((a, b) => a.at - b.at);
  return all.length > MAX_FIXES ? all.slice(all.length - MAX_FIXES) : all;
}

/** Everything the loop touches outside itself: swapped for fakes in tests. */
export interface LiveDeps {
  fetchLive(flightId: string): Promise<LiveResponse>;
  /** Epoch ms. */
  now(): number;
  visible(): boolean;
  online(): boolean;
  /** Calls back on any pointer, wheel, key or touch input. Returns the unsubscribe. */
  onInput(cb: () => void): () => void;
  /** Calls back when the tab is shown or hidden, or the connection changes. */
  onWake(cb: () => void): () => void;
}

export function browserDeps(): LiveDeps {
  return {
    fetchLive: (id) => api<LiveResponse>(`/api/live/${encodeURIComponent(id)}`),
    now: () => Date.now(),
    visible: () => document.visibilityState === "visible",
    online: () => getState().online,
    onInput(cb) {
      const events = ["pointerdown", "wheel", "keydown", "touchstart"] as const;
      for (const e of events) document.addEventListener(e, cb, { capture: true, passive: true });
      return () => {
        for (const e of events) document.removeEventListener(e, cb, { capture: true });
      };
    },
    onWake(cb) {
      document.addEventListener("visibilitychange", cb);
      addEventListener("online", cb);
      addEventListener("offline", cb);
      return () => {
        document.removeEventListener("visibilitychange", cb);
        removeEventListener("online", cb);
        removeEventListener("offline", cb);
      };
    },
  };
}

/** One flight's loop. `getFlight` returns the flight as the store has it (not merged). */
export class LiveLoop {
  entry: LiveEntry;
  private running = false;
  private halted = false;
  private idle = false;
  private inFlight = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private lastInputAt = 0;
  private lastAttemptAt = Number.NEGATIVE_INFINITY;
  private pausedUntil = 0;
  private offs: Array<() => void> = [];

  constructor(
    private readonly id: string,
    private readonly deps: LiveDeps,
    private readonly getFlight: () => FlightView | null,
    private readonly onChange: (e: LiveEntry) => void,
    seed: LiveEntry = OFF,
  ) {
    this.entry = seed;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.halted = false;
    this.idle = false;
    this.lastInputAt = this.deps.now();
    if (this.entry.state !== "off") this.set({ state: "off" });
    this.offs = [this.deps.onInput(() => this.input()), this.deps.onWake(() => this.wake())];
    this.armIdle();
    this.evaluate(true);
  }

  stop() {
    if (!this.running) return;
    this.running = false;
    this.clearTimers();
    for (const off of this.offs) off();
    this.offs = [];
    if (this.entry.state !== "off") this.set({ state: "off" });
  }

  /** The flight changed: look again at whether the loop should run. */
  poke() {
    if (this.running) this.evaluate(false);
  }

  /** The Resume button. */
  resume() {
    if (!this.running) return;
    this.unIdle();
    this.evaluate(true);
  }

  /** Back from idle: the user is here, so the clock starts again and the old label goes. */
  private unIdle() {
    if (this.entry.state === "idle")
      this.set({ state: this.entry.fixes.length > 0 ? "live" : "off" });
    this.idle = false;
    this.lastInputAt = this.deps.now();
    this.armIdle();
  }

  private input() {
    this.lastInputAt = this.deps.now();
    if (this.idle) this.resume();
  }

  private wake() {
    if (!this.running) return;
    if (this.deps.visible()) {
      // Back in front: the user is here again, and the position is old: ask now.
      this.unIdle();
      this.halted = false;
      this.evaluate(true);
    } else {
      this.evaluate(false);
    }
  }

  private armIdle() {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    const left = this.lastInputAt + CONFIG.adsb.liveIdleMs - this.deps.now();
    this.idleTimer = setTimeout(() => this.idleCheck(), Math.max(0, left));
  }

  private idleCheck() {
    this.idleTimer = null;
    if (!this.running) return;
    const left = this.lastInputAt + CONFIG.adsb.liveIdleMs - this.deps.now();
    if (left > 0) return this.armIdle();
    this.idle = true;
    this.clearFetchTimer();
    this.set({ state: "idle" });
  }

  private clearFetchTimer() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private clearTimers() {
    this.clearFetchTimer();
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
  }

  /** Decides what happens next: nothing, a request soon, or a later look. */
  private evaluate(immediate: boolean) {
    if (!this.running || this.idle || this.halted || this.inFlight) return;
    this.clearFetchTimer();
    const f = this.getFlight();
    const now = this.deps.now();
    if (!f || !this.deps.visible() || !this.deps.online()) {
      return this.goOff(null);
    }
    const merged = withLive(f, this.entry.fixes);
    if (!liveEligible(merged, Math.floor(now / 1000))) return this.goOff(RECHECK_MS);
    const wait = Math.max(
      0,
      this.pausedUntil - now,
      immediate ? 0 : this.lastAttemptAt + CONFIG.adsb.liveEveryMs - now,
    );
    this.timer = setTimeout(() => void this.tick(), wait);
  }

  /** Not running requests. `recheck`: look again after this long (state of the flight can change). */
  private goOff(recheck: number | null) {
    if (this.entry.state !== "off") this.set({ state: "off" });
    if (recheck != null) this.timer = setTimeout(() => this.evaluate(false), recheck);
  }

  private async tick() {
    this.timer = null;
    if (!this.running || this.idle || this.inFlight) return;
    // The world may have changed while we waited.
    const f = this.getFlight();
    if (
      !f ||
      !this.deps.visible() ||
      !this.deps.online() ||
      !liveEligible(withLive(f, this.entry.fixes), Math.floor(this.deps.now() / 1000))
    ) {
      return this.evaluate(false);
    }
    this.inFlight = true;
    this.lastAttemptAt = this.deps.now();
    let res: LiveResponse | null = null;
    let failed: unknown = null;
    try {
      res = await this.deps.fetchLive(this.id);
    } catch (e) {
      failed = e;
    }
    this.inFlight = false;
    if (!this.running) return;
    const now = this.deps.now();
    if (res == null) {
      // 401/404: this flight isn't ours to see (any more); stop until something wakes us.
      if (failed instanceof ApiError && (failed.status === 401 || failed.status === 404)) {
        this.halted = true;
        return this.set({ state: "off" });
      }
      this.pausedUntil = now + MIN_PAUSE_MS;
      this.set({ state: "error" });
    } else if (res.state === "fix") {
      this.pausedUntil = 0;
      this.set({
        state: "live",
        fixes: addFixes(this.entry.fixes, [res.fix]),
        fetchedAt: now,
      });
    } else if (res.state === "none") {
      this.pausedUntil = 0;
      this.set({ state: "none", fetchedAt: now });
    } else {
      this.pausedUntil = now + Math.max(MIN_PAUSE_MS, res.retryAfterSec * 1000);
      this.set({
        state:
          res.reason === "budget"
            ? "paused-budget"
            : res.reason === "rate"
              ? "paused-rate"
              : "error",
        fetchedAt: now,
      });
    }
    this.evaluate(false);
  }

  private set(change: Partial<LiveEntry>) {
    this.entry = { ...this.entry, ...change };
    this.onChange(this.entry);
  }
}

// ---- The session store and the hook ----

const changes = createObservable();
const entries = new Map<string, LiveEntry>();
const flights = new Map<string, FlightView>();
const loops = new Map<string, { loop: LiveLoop; refs: number }>();
let depsOverride: LiveDeps | null = null;

onSignOut(() => {
  for (const { loop } of loops.values()) loop.stop();
  loops.clear();
  entries.clear();
  flights.clear();
  changes.emit();
});

/** Test seam: replaces the browser (null puts it back). Call before any loop starts. */
export function setLiveDeps(d: LiveDeps | null) {
  depsOverride = d;
}

export const getLive = (id: string): LiveEntry => entries.get(id) ?? OFF;

function acquire(id: string) {
  let slot = loops.get(id);
  if (!slot) {
    const loop = new LiveLoop(
      id,
      depsOverride ?? browserDeps(),
      () => flights.get(id) ?? null,
      (e) => {
        entries.set(id, e);
        changes.emit();
      },
      getLive(id),
    );
    slot = { loop, refs: 0 };
    loops.set(id, slot);
  }
  slot.refs++;
  if (slot.refs === 1) slot.loop.start();
}

function release(id: string) {
  const slot = loops.get(id);
  if (!slot) return;
  slot.refs--;
  if (slot.refs > 0) return;
  slot.loop.stop();
  loops.delete(id);
}

/** The Resume button of the Live card. */
export function resumeLive(id: string) {
  loops.get(id)?.loop.resume();
}

/**
 * Runs the live loop for the flight on show and returns its state. Several components may call it
 * for one flight; they share one loop. Pass the flight as the store has it (not merged). Null:
 * nothing is open.
 */
export function useLive(f: FlightView | null): LiveEntry {
  const id = f?.id ?? null;
  if (id && f) flights.set(id, f);
  const [entry, setEntry] = useState(() => (id ? getLive(id) : OFF));
  const poked = useRef(f);
  useEffect(() => {
    if (!id) return;
    acquire(id);
    setEntry(getLive(id));
    const off = changes.subscribe(() => setEntry(getLive(id)));
    return () => {
      off();
      release(id);
    };
  }, [id]);
  useEffect(() => {
    if (id && poked.current !== f) loops.get(id)?.loop.poke();
    poked.current = f;
  }, [id, f]);
  return id ? entry : OFF;
}

/** The flight with the live fixes merged in, and the live state. For the sheet and the map. */
export function useLiveFlight<T extends FlightView>(
  f: T | null,
): { flight: T | null; live: LiveEntry } {
  const live = useLive(f);
  const fixes = live.fixes;
  const merged = useRef<{ f: T; fixes: LiveFix[]; out: T } | null>(null);
  if (!f) return { flight: null, live };
  if (!merged.current || merged.current.f !== f || merged.current.fixes !== fixes) {
    merged.current = { f, fixes, out: withLive(f, fixes) as T };
  }
  return { flight: merged.current.out, live };
}
