import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DETECT, detect } from "../src/adsb/detect.ts";
import { setTestDeps } from "../src/deps.ts";
import type { Env } from "../src/env.ts";
import { setState } from "../src/lib/state.ts";
import {
  ADSB,
  nextAdsbCheck,
  nextStatusPoll,
  nextTrackFetch,
  statusStages,
  TRACK_FETCH,
} from "../src/poll/schedule.ts";
import { OPENSKY_HEALTH, type OpenSkyHealth, POLL_RETRY, tick } from "../src/poll/tick.ts";
import type { OpenSkyResult } from "../src/track/opensky.ts";
import { ac, FakeAdsb, FakeProvider, FakeTrace, klState, T0 } from "./fakes.ts";
import { type Client, db, owner, resetDb } from "./helpers.ts";

/** Poller edge cases: one block per behaviour. */
const M = 60;
const H = 3600;
const normal = { mode: "normal" as const, adsbFallback: false };
const AMS = { lat: 52.3086, lon: 4.7639 };
const LHR = { lat: 51.47, lon: -0.4543 };
const JFK = { lat: 40.6413, lon: -73.7781 };

function airborne() {
  return klState({
    status: "departed",
    times: {
      gateDep: { scheduled: T0, actual: T0 },
      rwyDep: { scheduled: T0 + 900, actual: T0 + 900 },
      rwyArr: { scheduled: T0 + 4 * H },
      gateArr: { scheduled: T0 + 4 * H + 600 },
    },
  });
}

describe("a takeoff nobody saw in the window", () => {
  it("keeps asking every 5 min between the takeoff and landing windows", () => {
    const s = klState({
      times: {
        gateDep: { scheduled: T0 },
        rwyDep: { scheduled: T0 + 900 },
        rwyArr: { scheduled: T0 + 4 * H },
        gateArr: { scheduled: T0 + 4 * H + 600 },
      },
    });
    const now = T0 + 900 + ADSB.depUntil + 10 * M;
    expect(nextAdsbCheck(s, now, now, null)).toBe(now + 5 * M);
    // Still 2 min inside the takeoff window, and again from 25 min before landing.
    const early = T0 + 900 + 10 * M;
    expect(nextAdsbCheck(s, early, early, null)).toBe(early + 2 * M);
    const late = T0 + 4 * H - 10 * M;
    expect(nextAdsbCheck(s, late, late, null)).toBe(late + 2 * M);
  });

  it("one status poll 45 min after the takeoff time, only while no takeoff is seen", () => {
    const at = T0 + 900 + ADSB.depUntil;
    expect(statusStages(klState(), normal)).toContain(at);
    expect(statusStages(klState({ status: "departed" }), normal)).not.toContain(at);
    expect(statusStages(klState(), { mode: "lean", adsbFallback: false })).not.toContain(at);
  });

  it("a plane found en route after our departure time is ours; the takeoff is worked back", () => {
    // AMS–JFK, found 1,000 km out over the Atlantic, heading west.
    const pos = { lat: 53.5, lon: -10.5 };
    const now = T0 + 3 * H;
    const m = detect({
      aircraft: ac({ ...pos, onGround: false, altFt: 36000, gsKt: 460, trackDeg: 275 }),
      origin: AMS,
      dest: JFK,
      now,
      memory: {},
      takeoffNotBefore: T0 - 15 * M,
    });
    expect(m.takeoffLate).toBe(true);
    expect(m.takeoffAt).toBeGreaterThan(T0 - 15 * M - 1);
    expect(m.takeoffAt).toBeLessThan(now - H);
    // Not before our flight could have left, not flying the other way, and not without the time.
    const base = {
      aircraft: ac({ ...pos, onGround: false, altFt: 36000, gsKt: 460, trackDeg: 275 }),
      origin: AMS,
      dest: JFK,
      now,
      memory: {},
    };
    expect(detect({ ...base, takeoffNotBefore: now + H }).takeoffAt).toBeUndefined();
    expect(detect(base).takeoffAt).toBeUndefined();
    expect(
      detect({
        ...base,
        aircraft: ac({ ...pos, onGround: false, altFt: 36000, gsKt: 460, trackDeg: 95 }),
        takeoffNotBefore: T0,
      }).takeoffAt,
    ).toBeUndefined();
  });
});

describe("the arrival polls follow ADS-B", () => {
  it("count from the landing once it is recorded (37 min early: polled 10 and 35 min after)", () => {
    const s = airborne();
    const landedAt = T0 + 4 * H - 37 * M;
    s.times.rwyArr.actual = landedAt;
    s.status = "landed";
    expect(statusStages(s, normal)).toEqual([landedAt + 10 * M, landedAt + 35 * M]);
  });

  it("never run before the live estimate of a plane that is late in the air", () => {
    const s = airborne();
    const est = T0 + 5 * H; // an hour late
    expect(statusStages(s, normal, est)).toEqual([est + 10 * M, est + 35 * M]);
    // An early estimate does not pull them forward: the landing itself does that.
    expect(statusStages(s, normal, T0 + 3 * H)).toEqual([
      T0 + 4 * H + 600 + 5 * M,
      T0 + 4 * H + 600 + 30 * M,
    ]);
    const now = T0 + 4 * H + 600 + 6 * M;
    expect(nextStatusPoll(s, T0, now, normal, est)).toBe(est + 10 * M);
    expect(nextStatusPoll(s, T0, now, normal)).toBe(now);
  });
});

describe("a diverted flight is followed to the ground", () => {
  it("keeps sampling a diverted flight that took off, for 3 h past the schedule", () => {
    const s = airborne();
    s.status = "diverted";
    const now = T0 + 2 * H;
    expect(nextAdsbCheck(s, now, now, null)).toBe(now + 5 * M);
    const far = T0 + 4 * H + 2 * H;
    expect(nextAdsbCheck(s, far, far, null)).toBe(far + 5 * M);
    const tooFar = T0 + 4 * H + ADSB.divertedUntil;
    expect(nextAdsbCheck(s, tooFar, tooFar, null)).toBeNull();
    expect(nextAdsbCheck(klState({ status: "diverted" }), T0, T0, null)).toBeNull();
  });

  it("a landing counts anywhere, by a ground fix or by going slow", () => {
    const paris = { lat: 49.01, lon: 2.55 };
    const base = { origin: AMS, dest: LHR, now: 20_000, memory: { takeoffAt: 15_000 } };
    const ground = ac({ ...paris, onGround: true, gsKt: 12 });
    expect(detect({ ...base, aircraft: ground }).landedAt).toBeUndefined();
    expect(detect({ ...base, aircraft: ground, anywhere: true }).landedAt).toBe(19_999);
    const slow = ac({ ...paris, onGround: false, altFt: 400, gsKt: 40 });
    expect(detect({ ...base, aircraft: slow, anywhere: true }).landedAt).toBe(19_999);
    // Not during the takeoff roll.
    expect(
      detect({ ...base, memory: { takeoffAt: 19_900 }, aircraft: ground, anywhere: true }).landedAt,
    ).toBeUndefined();
  });
});

describe("OpenSky's empty answer gets one late retry", () => {
  it("3 h after landing, then never", () => {
    const s = airborne();
    s.times.rwyArr.actual = T0 + 3 * H;
    const empty = { openskyTries: 1, openskyStatus: "empty", openskyAt: T0 + 3 * H + 15 * M };
    expect(nextTrackFetch(s, "484506", empty, T0 + 3 * H + 16 * M, true)).toBe(
      T0 + 3 * H + TRACK_FETCH.emptyRetryAfter,
    );
    expect(nextTrackFetch(s, "484506", { ...empty, openskyTries: 2 }, T0 + 7 * H, true)).toBeNull();
  });
});

describe("the aircraft's next leg is not our path", () => {
  const lastFix = {
    lat: 51.75,
    lon: 0.25, // about 58 km from LHR, still at 9,000 ft
    at: 19_000,
    gsKt: 260,
    trackDeg: 250,
    altFt: 9000,
    onGround: false,
  };
  it("seen close to the destination, unseen for 15 min, then farther away: it landed", () => {
    const m = detect({
      aircraft: ac({ lat: 52.6, lon: 1.5, onGround: false, altFt: 20000, gsKt: 400, trackDeg: 60 }),
      origin: AMS,
      dest: LHR,
      now: 19_000 + 50 * M,
      memory: { takeoffAt: 15_000, lastFix },
    });
    expect(m.landedAt).toBeGreaterThan(19_000);
    expect(m.landedAt).toBeLessThan(19_000 + 20 * M);
    expect(m.lastFix).toEqual(lastFix); // the next leg's fix never enters the memory
  });
  it("a short gap, or a plane still coming closer, is still our flight", () => {
    const closer = ac({ lat: 51.5, lon: -0.2, onGround: false, altFt: 3000, gsKt: 160 });
    const m = detect({
      aircraft: closer,
      origin: AMS,
      dest: LHR,
      now: 19_000 + 20 * M,
      memory: { takeoffAt: 15_000, lastFix },
    });
    expect(m.landedAt).toBeUndefined();
    expect(m.lastFix?.lat).toBe(51.5);
  });
});

describe("the 2-minute rhythm only when there is something to see", () => {
  it("an overdue plane without a fix is asked about every 5 min after 10 min", () => {
    const s = airborne();
    const soon = T0 + 4 * H + 5 * M;
    expect(nextAdsbCheck(s, soon, soon, null)).toBe(soon + 2 * M);
    const overdue = T0 + 4 * H + ADSB.overdueFast + M;
    expect(nextAdsbCheck(s, overdue, overdue, null)).toBe(overdue + 5 * M);
    // With a live estimate the 2-minute rhythm stays, however late the plane is.
    expect(nextAdsbCheck(s, overdue, overdue, null, overdue + 12 * M)).toBe(overdue + 2 * M);
  });
});

describe("landing at a high airport", () => {
  const MEX = { lat: 19.4361, lon: -99.0719 }; // 7,300 ft up
  it("slow and very close is landed, whatever the barometric altitude", () => {
    const m = detect({
      aircraft: ac({ lat: 19.44, lon: -99.08, onGround: false, altFt: 7400, gsKt: 35 }),
      origin: JFK,
      dest: MEX,
      now: 50_000,
      memory: { takeoffAt: 30_000 },
    });
    expect(m.landedAt).toBe(49_999);
  });
  it("vanished on short final at approach speed is landed", () => {
    const m = detect({
      aircraft: null,
      origin: JFK,
      dest: MEX,
      now: 50_000,
      memory: {
        takeoffAt: 30_000,
        lastFix: {
          lat: 19.5,
          lon: -99.03, // about 8 km out
          at: 50_000 - DETECT.vanishAfter,
          gsKt: 150,
          trackDeg: 230,
          altFt: 8200,
          onGround: false,
        },
      },
    });
    expect(m.landedAt).toBe(50_000 - DETECT.vanishAfter + 60);
  });
  it("an overflight at cruise speed is not", () => {
    const m = detect({
      aircraft: null,
      origin: JFK,
      dest: MEX,
      now: 50_000,
      memory: {
        takeoffAt: 30_000,
        lastFix: {
          lat: 19.5,
          lon: -99.03,
          at: 49_000,
          gsKt: 430,
          trackDeg: 230,
          altFt: 36000,
          onGround: false,
        },
      },
    });
    expect(m.landedAt).toBeUndefined();
  });
});

class FakeOpenSky {
  calls = 0;
  next: OpenSkyResult = { ok: true, status: 200, ms: 1, fixes: [], requests: 2 };
  fn = async () => {
    this.calls++;
    return this.next;
  };
}

interface Row {
  rev: number;
  last_polled_at: number | null;
  poll_fail_count: number;
  next_adsb_at: number | null;
  next_poll_at: number | null;
  next_track_at: number | null;
  arr_rwy_act: number | null;
  last_error: string | null;
}
const flightRow = async () => (await db().first<Row>("SELECT * FROM flight")) as Row;

describe("the poller edge cases, end to end", () => {
  let provider: FakeProvider;
  let adsb: FakeAdsb;
  let opensky: FakeOpenSky;
  const trace = new FakeTrace();
  let client: Client;
  const withSecrets: Env = { ...env, OPENSKY_CLIENT_ID: "id", OPENSKY_CLIENT_SECRET: "secret" };

  beforeEach(async () => {
    await resetDb();
    provider = new FakeProvider();
    adsb = new FakeAdsb();
    opensky = new FakeOpenSky();
    setTestDeps({ provider, adsb: adsb.fn });
    ({ client } = await owner());
    const look = await client.json<{ candidates: { id: string }[] }>("/api/flights/lookup", {
      query: "KL1521",
      date: "2026-12-03",
    });
    await client.json("/api/flights", { flightId: look.body.candidates[0]?.id, role: "traveller" });
  });
  afterEach(() => setTestDeps({}));

  const run = (now: number, a: FakeAdsb["fn"] = adsb.fn) =>
    tick(withSecrets, db(), { now, provider, adsb: a, opensky: opensky.fn, trace: trace.fn });

  it("a failed status poll is retried once after 3 min before the stage counts", async () => {
    const now = T0 - 20 * M;
    await db().run(
      "UPDATE flight SET next_poll_at = ?, last_polled_at = ?, inbound_checked_at = ?",
      now,
      now - 20 * M,
      now,
    );
    const ok = provider.lookup.bind(provider);
    let calls = 0;
    provider.lookup = async () => {
      calls++;
      return {
        ok: false,
        error: "server",
        status: 503,
        units: 0,
        ms: 1,
        endpoint: "/fake",
        raw: "",
      };
    };
    await run(now);
    let r = await flightRow();
    expect(r.last_polled_at).toBe(now - 20 * M); // the stage is still open
    expect(r.poll_fail_count).toBe(1);
    expect(r.next_poll_at).toBe(now + POLL_RETRY.after);

    await run(now + POLL_RETRY.after);
    r = await flightRow();
    expect(calls).toBe(2);
    expect(r.last_polled_at).toBe(now + POLL_RETRY.after); // the retry failed too: stage done
    expect(r.next_poll_at).toBeGreaterThan(now + POLL_RETRY.after + 10 * M);

    provider.lookup = ok;
  });

  it("a flight that throws in the ADS-B step waits 10 min on every wake-up", async () => {
    const now = T0 + 10 * M;
    await db().run(
      "UPDATE flight SET next_adsb_at = ?, next_poll_at = NULL, inbound_checked_at = ?",
      now,
      now,
    );
    const report = await run(now, async () => {
      throw new Error("boom");
    });
    expect(report.due).toBe(1);
    const r = await flightRow();
    expect(r.next_adsb_at).toBe(now + 600);
    expect(r.next_poll_at).toBe(now + 600);
    expect(r.next_track_at).toBeNull();
    expect(r.last_error).toContain("boom");
    expect((await run(now + 60)).due).toBe(0);
  });

  it("three refusals in a row pause OpenSky for a day, with one owner notice", async () => {
    const landedAt = T0 + 2 * H;
    await db().run(
      `UPDATE flight SET status = 'landed', dep_rwy_act = ?, arr_rwy_act = ?, icao24 = '484506',
         next_track_at = ?, next_poll_at = NULL, next_adsb_at = NULL, inbound_checked_at = ?,
         adsb_json = ?`,
      T0 + 900,
      landedAt,
      landedAt + 15 * M,
      landedAt,
      // The trace is done: OpenSky only goes after it.
      JSON.stringify({
        takeoffAt: T0 + 900,
        landedAt,
        traceTries: 1,
        traceStatus: "merged",
      }),
    );
    const before: OpenSkyHealth = {
      refused: OPENSKY_HEALTH.pauseAfter - 1,
      pausedUntil: null,
      notify: false,
    };
    await setState(db(), "opensky", before, landedAt);
    opensky.next = { ok: false, status: 403, ms: 1, error: "blocked", requests: 2 };
    const now = landedAt + 15 * M;
    await run(now);
    expect(opensky.calls).toBe(1);
    const st = await db().first<{ value: string }>(
      "SELECT value FROM app_state WHERE key = 'opensky'",
    );
    expect(JSON.parse(st?.value ?? "{}")).toEqual({
      refused: 0,
      pausedUntil: now + OPENSKY_HEALTH.pauseFor,
      notify: false,
    });
    const notices = await db().first<{ n: number }>(
      "SELECT COUNT(*) AS n FROM flight_event WHERE flight_id = 'admin' AND summary LIKE 'OpenSky%'",
    );
    expect(notices?.n).toBe(1);
    // The retry waits for the pause to end and nothing is asked meanwhile.
    expect((await flightRow()).next_track_at).toBe(now + OPENSKY_HEALTH.pauseFor);
    await run(now + 31 * M);
    expect(opensky.calls).toBe(1);
  });
});
