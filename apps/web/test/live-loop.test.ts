import type { FlightView, LiveFix, LiveResponse } from "@jetward/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../src/data/api.ts";
import {
  addFixes,
  type LiveDeps,
  type LiveEntry,
  LiveLoop,
  liveEligible,
} from "../src/data/live.ts";
import { ARR, DEP, flight } from "./fixture.ts";

const S = 1000;
const MIN = 60 * S;
/** 10:50 UTC, 50 minutes into the flight. */
const NOW = (DEP + 3000) * 1000;

function airborne(): FlightView {
  const f = flight();
  f.state.status = "departed";
  f.state.times.gateDep = { scheduled: DEP, actual: DEP + 60 };
  f.state.times.rwyDep = { scheduled: DEP + 600, actual: DEP + 700 };
  f.adsb = { takeoffAt: DEP + 700, landedAt: null, lastFix: null };
  return f;
}

let n = 0;
const fixAt = (atMs: number): LiveFix => ({
  at: atMs,
  lat: 52 - ++n / 100,
  lon: 3,
  altFt: 30000,
  onGround: false,
  gsKt: 450,
  trackDeg: 270,
  rateFpm: 0,
  mach: null,
  navAltFt: null,
  squawk: null,
  emergency: null,
});

/** The browser, faked: what the loop asks, and the events a test can fire. */
class Fake implements LiveDeps {
  visibleNow = true;
  onlineNow = true;
  calls = 0;
  reply: () => Promise<LiveResponse> = async () => ({ state: "fix", fix: fixAt(Date.now()) });
  inputs = new Set<() => void>();
  wakes = new Set<() => void>();
  fetchLive = async () => {
    this.calls++;
    return this.reply();
  };
  now = () => Date.now();
  visible = () => this.visibleNow;
  online = () => this.onlineNow;
  onInput = (cb: () => void) => {
    this.inputs.add(cb);
    return () => void this.inputs.delete(cb);
  };
  onWake = (cb: () => void) => {
    this.wakes.add(cb);
    return () => void this.wakes.delete(cb);
  };
  input() {
    for (const cb of [...this.inputs]) cb();
  }
  wake() {
    for (const cb of [...this.wakes]) cb();
  }
}

describe("the live loop", () => {
  let fake: Fake;
  let flightNow: FlightView | null;
  let seen: LiveEntry[];
  let loop: LiveLoop;
  const state = () => loop.entry.state;
  const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms);

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    fake = new Fake();
    flightNow = airborne();
    seen = [];
    loop = new LiveLoop(
      "f1",
      fake,
      () => flightNow,
      (e) => seen.push(e),
    );
  });
  afterEach(() => {
    loop.stop();
    vi.useRealTimers();
  });

  it("asks on open, then every 15 s, and collects the fixes", async () => {
    loop.start();
    await tick(0);
    expect(fake.calls).toBe(1);
    expect(state()).toBe("live");
    await tick(14 * S);
    expect(fake.calls).toBe(1);
    await tick(1 * S);
    expect(fake.calls).toBe(2);
    await tick(30 * S);
    expect(fake.calls).toBe(4);
    expect(loop.entry.fixes).toHaveLength(4);
    expect(loop.entry.fetchedAt).toBe(Date.now());
  });

  it("stops when the tab is hidden and asks at once when it is shown again", async () => {
    loop.start();
    await tick(0);
    fake.visibleNow = false;
    fake.wake();
    expect(state()).toBe("off");
    await tick(2 * MIN);
    expect(fake.calls).toBe(1);
    fake.visibleNow = true;
    fake.wake();
    await tick(0);
    expect(fake.calls).toBe(2);
    expect(state()).toBe("live");
  });

  it("stops offline and comes back online", async () => {
    loop.start();
    await tick(0);
    fake.onlineNow = false;
    fake.wake();
    await tick(MIN);
    expect(fake.calls).toBe(1);
    expect(state()).toBe("off");
    fake.onlineNow = true;
    fake.wake();
    await tick(0);
    expect(fake.calls).toBe(2);
  });

  it("goes idle after 10 minutes without input and stops asking", async () => {
    loop.start();
    await tick(9 * MIN);
    const before = fake.calls;
    expect(state()).toBe("live");
    await tick(1 * MIN + 1);
    expect(state()).toBe("idle");
    const at = fake.calls;
    expect(at).toBeGreaterThan(before);
    await tick(5 * MIN);
    expect(fake.calls).toBe(at);
  });

  it("any input restarts an idle loop; input before that pushes idle back", async () => {
    loop.start();
    await tick(8 * MIN);
    fake.input(); // resets the clock
    await tick(8 * MIN);
    expect(state()).toBe("live");
    await tick(3 * MIN);
    expect(state()).toBe("idle");
    const at = fake.calls;
    fake.input();
    await tick(0);
    expect(fake.calls).toBe(at + 1);
    expect(state()).toBe("live");
  });

  it("resume() restarts an idle loop too", async () => {
    loop.start();
    await tick(11 * MIN);
    expect(state()).toBe("idle");
    const at = fake.calls;
    loop.resume();
    await tick(0);
    expect(fake.calls).toBe(at + 1);
  });

  it("a paused answer waits retryAfterSec, at least 30 s", async () => {
    fake.reply = async () => ({ state: "paused", reason: "rate", retryAfterSec: 5 });
    loop.start();
    await tick(0);
    expect(state()).toBe("paused-rate");
    await tick(29 * S);
    expect(fake.calls).toBe(1);
    await tick(1 * S);
    expect(fake.calls).toBe(2);

    fake.reply = async () => ({ state: "paused", reason: "budget", retryAfterSec: 900 });
    await tick(30 * S);
    expect(state()).toBe("paused-budget");
    const at = fake.calls;
    await tick(7 * MIN);
    fake.input(); // stay clear of the idle pause
    await tick(7 * MIN);
    expect(fake.calls).toBe(at);
    await tick(1 * MIN);
    expect(fake.calls).toBe(at + 1);
  });

  it("a failed request is 'error' and is tried again after 30 s", async () => {
    fake.reply = async () => {
      throw new ApiError(0, "offline");
    };
    loop.start();
    await tick(0);
    expect(state()).toBe("error");
    await tick(29 * S);
    expect(fake.calls).toBe(1);
    await tick(1 * S);
    expect(fake.calls).toBe(2);
  });

  it("a 404 stops it until the tab is shown again", async () => {
    fake.reply = async () => {
      throw new ApiError(404, "not_found");
    };
    loop.start();
    await tick(0);
    expect(state()).toBe("off");
    await tick(2 * MIN);
    expect(fake.calls).toBe(1);
  });

  it("'none' keeps the fixes it has and keeps asking", async () => {
    loop.start();
    await tick(0);
    fake.reply = async () => ({ state: "none" });
    await tick(15 * S);
    expect(state()).toBe("none");
    expect(loop.entry.fixes).toHaveLength(1);
    await tick(15 * S);
    expect(fake.calls).toBe(3);
  });

  it("waits while the plane is on the ground and starts when it is in the air", async () => {
    flightNow = flight(); // scheduled, nothing flown
    vi.setSystemTime((DEP - 7200) * S);
    loop.start();
    await tick(2 * MIN);
    expect(fake.calls).toBe(0);
    expect(state()).toBe("off");
    flightNow = airborne();
    vi.setSystemTime(NOW);
    fake.input(); // the test jumped the clock two hours: the user is here
    await tick(60 * S); // the next look (every 30 s) finds it airborne
    expect(fake.calls).toBeGreaterThanOrEqual(1);
    expect(state()).toBe("live");
  });

  it("stops when the flight lands", async () => {
    loop.start();
    await tick(0);
    const landed = airborne();
    landed.state.status = "landed";
    landed.state.times.rwyArr = { actual: DEP + 3100 };
    flightNow = landed;
    loop.poke();
    await tick(MIN);
    expect(fake.calls).toBe(1);
    expect(state()).toBe("off");
  });

  it("stop() ends the timers and the listeners", async () => {
    loop.start();
    await tick(0);
    loop.stop();
    expect(fake.inputs.size).toBe(0);
    expect(fake.wakes.size).toBe(0);
    await tick(5 * MIN);
    expect(fake.calls).toBe(1);
  });
});

describe("liveEligible", () => {
  const at = (s: number) => Math.floor(s);
  it("is true in the air and false on the ground, for manual flights and after landing", () => {
    expect(liveEligible(airborne(), at(DEP + 3000))).toBe(true);
    expect(liveEligible(flight(), at(DEP - 7200))).toBe(false);
    expect(liveEligible({ ...airborne(), manual: true }, at(DEP + 3000))).toBe(false);
    const landed = airborne();
    landed.state.status = "arrived";
    landed.state.times.rwyArr = { actual: ARR - 200 };
    landed.state.times.gateArr = { actual: ARR };
    expect(liveEligible(landed, at(ARR + 7200))).toBe(false);
  });

  it("is true before take-off while the inbound aircraft is in the air heading our way", () => {
    const f = flight();
    f.state.tail = "PH-BXA";
    const now = DEP - 3600 + 60;
    f.adsb = {
      takeoffAt: null,
      landedAt: null,
      lastFix: {
        lat: 52.5,
        lon: 2.0,
        at: DEP - 3600,
        gsKt: 400,
        altFt: 20000,
        onGround: false,
        trackDeg: 90,
      },
    };
    expect(liveEligible(f, now)).toBe(true);
    f.adsb.lastFix = {
      ...(f.adsb.lastFix as NonNullable<typeof f.adsb.lastFix>),
      onGround: true,
      lat: 52.31,
      lon: 4.77,
    };
    expect(liveEligible(f, now)).toBe(false); // parked at our origin
  });
});

describe("addFixes", () => {
  it("dedupes by time (the newer copy wins), sorts and keeps the newest 400", () => {
    const a = fixAt(1000);
    const b = fixAt(2000);
    const b2 = { ...fixAt(2000), altFt: 1 };
    expect(addFixes([b, a], [b2]).map((x) => [x.at, x.altFt])).toEqual([
      [1000, 30000],
      [2000, 1],
    ]);
    const many = Array.from({ length: 450 }, (_, i) => fixAt(i + 1));
    const out = addFixes([], many);
    expect(out).toHaveLength(400);
    expect(out[0]?.at).toBe(51);
    expect(out[399]?.at).toBe(450);
  });
});
