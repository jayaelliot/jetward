import { CONFIG, type TrackFix } from "@jetward/core";
import { describe, expect, it } from "vitest";
import { initialHealth, nextRequestAt, record } from "../src/adsb/health.ts";
import { nextAdsbCheck, nextTrackFetch, TRACK_FETCH } from "../src/poll/schedule.ts";
import {
  fetchOpenSkyTrack,
  OPENSKY_TOKEN_URL,
  openskyCreds,
  parseOpenSkyPath,
} from "../src/track/opensky.ts";
import { appendFix, fixBelongs, mergeTrack, thin } from "../src/track/track.ts";
import { klState, T0 } from "./fakes.ts";

const M = 60;
const H = 3600;

/** KL 1521 with a 4 h schedule, airborne since T0 + 15 min. */
function airborne() {
  const s = klState({
    status: "departed",
    times: {
      gateDep: { scheduled: T0, actual: T0 },
      rwyDep: { scheduled: T0 + 900, actual: T0 + 900 },
      rwyArr: { scheduled: T0 + 4 * H },
      gateArr: { scheduled: T0 + 4 * H + 600 },
    },
  });
  return s;
}

describe("airborne ADS-B cadence", () => {
  it("every 5 min while cruising, by the schedule when there is no fix", () => {
    const s = airborne();
    const now = T0 + H;
    expect(nextAdsbCheck(s, now, now, null)).toBe(now + CONFIG.track.cruiseEvery);
  });

  it("every 2 min within 30 min of the scheduled landing without a fix", () => {
    const s = airborne();
    const now = T0 + 4 * H - 20 * M;
    expect(nextAdsbCheck(s, now, now, null)).toBe(now + CONFIG.track.approachEvery);
  });

  it("early landing: 2 min as soon as the ADS-B estimate says < 30 min, whatever the schedule", () => {
    const s = airborne();
    const now = T0 + 2 * H;
    const est = now + 25 * M; // two hours early by schedule
    expect(nextAdsbCheck(s, now, now, null)).toBe(now + 5 * M);
    expect(nextAdsbCheck(s, now, now, null, est)).toBe(now + 2 * M);
  });

  it("stops 40 min after the later of estimate and schedule, and once landed", () => {
    const s = airborne();
    expect(nextAdsbCheck(s, T0 + 4 * H + 39 * M, T0 + 4 * H + 39 * M, null)).toBeNull();
    const landed = airborne();
    landed.times.rwyArr.actual = T0 + 2 * H;
    expect(nextAdsbCheck(landed, T0 + 2 * H, T0 + 2 * H, null)).toBeNull();
  });

  it("waits out a 429 back-off", () => {
    const s = airborne();
    const now = T0 + H;
    const h = record(initialHealth(), "rate_limited", now);
    expect(nextAdsbCheck(s, now, now, nextRequestAt(h))).toBe(now + 5 * M);
    const h2 = { ...h, backoffUntil: now + 9 * M };
    expect(nextAdsbCheck(s, now, now, nextRequestAt(h2))).toBe(now + 9 * M);
  });
});

const fx = (at: number, lat: number, lon: number, altFt: number | null = 30000): TrackFix => ({
  at,
  lat,
  lon,
  altFt,
});

describe("track append, dedupe, thinning", () => {
  it("appends in time order and ignores a repeat of the last fix", () => {
    const a = appendFix([], fx(100, 52, 4));
    expect(a).toHaveLength(1);
    const b = appendFix(a ?? [], fx(400, 52, 3));
    expect(b).toHaveLength(2);
    expect(appendFix(b ?? [], fx(400, 52, 3))).toBeNull();
    expect(appendFix(b ?? [], fx(300, 52, 3.5))).toBeNull();
  });

  it("thins past the cap, keeping the ends and the corners", () => {
    let pts: TrackFix[] = [];
    // A straight line east, then a sharp turn north: the corner must survive.
    for (let i = 0; i < 400; i++) pts.push(fx(i * 60, 10, i * 0.1));
    for (let i = 1; i <= 300; i++) pts.push(fx((400 + i) * 60, 10 + i * 0.1, 39.9));
    pts = pts.slice(0, CONFIG.track.maxPoints);
    const grown = appendFix(pts, fx(1e6, 40, 39.9));
    expect(grown?.length).toBeLessThanOrEqual(CONFIG.track.thinTo);
    expect(grown?.[0]).toEqual(pts[0]);
    expect(grown?.at(-1)?.at).toBe(1e6);
    expect(grown?.some((p) => p.lat === 10 && Math.abs(p.lon - 39.9) < 1e-6)).toBe(true);
    const t = thin(pts, 50);
    expect(t.length).toBeLessThanOrEqual(50);
    for (let i = 1; i < t.length; i++)
      expect((t[i] as TrackFix).at).toBeGreaterThan((t[i - 1] as TrackFix).at);
  });

  it("on a dead-straight track, the top of climb and the start of descent survive", () => {
    // 100 points due east along the equator: the ground shape is a line, every triangle 0.
    const fixes: TrackFix[] = Array.from({ length: 100 }, (_, i) => ({
      at: i * 60,
      lat: 0,
      lon: i * 0.1,
      altFt: i <= 20 ? i * 1800 : i >= 80 ? (99 - i) * 1900 : 36000,
    }));
    const out = thin(fixes, 10);
    expect(out.length).toBeLessThanOrEqual(10);
    const ats = out.map((p) => p.at);
    expect(ats).toContain(20 * 60); // top of climb
    expect(ats).toContain(80 * 60); // top of descent
  });

  it("only fixes between our takeoff and landing belong to the leg", () => {
    const air = {
      lat: 52,
      lon: 3,
      at: 1000,
      gsKt: 400,
      trackDeg: 260,
      altFt: 30000,
      onGround: false,
    };
    expect(fixBelongs(air, {}, null, null)).toBe(false); // no takeoff yet (inbound leg?)
    expect(fixBelongs(air, { takeoffAt: 900 }, null, null)).toBe(true);
    expect(fixBelongs(air, {}, 900, null)).toBe(true); // takeoff from the provider
    expect(fixBelongs(air, { takeoffAt: 900 }, null, 950)).toBe(false); // already landed
    const ground = { ...air, onGround: true, at: 2000 };
    expect(fixBelongs(ground, { takeoffAt: 900 }, null, null)).toBe(false);
    expect(fixBelongs(ground, { takeoffAt: 900, landedAt: 2000 }, null, null)).toBe(true);
  });
});

describe("OpenSky merge", () => {
  const ours = [fx(1000, 1, 1), fx(1300, 1, 2), fx(3000, 1, 5)];
  it("fills only gaps over 7 min, never replaces our samples, ignores points outside the leg", () => {
    const theirs = [
      fx(800, 0, 0), // before takeoff
      fx(1150, 9, 9), // inside a 5-min gap: ours are good enough
      fx(1310, 9, 9), // within a minute of our sample
      fx(2000, 1, 3), // inside the 28-min gap
      fx(2500, 1, 4),
      fx(3000, 9, 9), // same time as ours
      fx(3600, 1, 6), // after landing
    ];
    const { fixes, added } = mergeTrack(ours, theirs, 900, 3500);
    expect(added).toBe(2);
    expect(fixes.map((f) => f.at)).toEqual([1000, 1300, 2000, 2500, 3000]);
    expect(fixes.find((f) => f.at === 3000)?.lat).toBe(1);
  });

  it("an empty track of ours takes OpenSky's whole leg", () => {
    const { fixes, added } = mergeTrack([], [fx(1000, 1, 1), fx(1500, 1, 2)], 900, 3500);
    expect(added).toBe(2);
    expect(fixes).toHaveLength(2);
  });
});

describe("OpenSky fetch schedule", () => {
  const landed = () => {
    const s = airborne();
    s.times.rwyArr.actual = T0 + 3 * H;
    return s;
  };
  const fresh = { openskyTries: 0, openskyStatus: null, openskyAt: null };
  it("15 min after landing, once; one retry 30 min after a failure; then never", () => {
    expect(nextTrackFetch(landed(), "484506", fresh, T0 + 3 * H, true)).toBe(
      T0 + 3 * H + TRACK_FETCH.after,
    );
    const failed = { openskyTries: 1, openskyStatus: "failed:server", openskyAt: T0 + 4 * H };
    expect(nextTrackFetch(landed(), "484506", failed, T0 + 4 * H, true)).toBe(
      T0 + 4 * H + TRACK_FETCH.retryAfter,
    );
    expect(
      nextTrackFetch(landed(), "484506", { ...failed, openskyTries: 2 }, T0 + 5 * H, true),
    ).toBeNull();
    expect(
      nextTrackFetch(
        landed(),
        "484506",
        { ...fresh, openskyStatus: "merged", openskyTries: 1 },
        T0 + 4 * H,
        true,
      ),
    ).toBeNull();
  });
  it("never without the secrets, a hex, or a landing", () => {
    expect(nextTrackFetch(landed(), "484506", fresh, T0 + 3 * H, false)).toBeNull();
    expect(nextTrackFetch(landed(), null, fresh, T0 + 3 * H, true)).toBeNull();
    expect(nextTrackFetch(airborne(), "484506", fresh, T0 + 3 * H, true)).toBeNull();
    expect(nextTrackFetch(landed(), "484506", fresh, T0 + 30 * H, true)).toBeNull();
  });
  it("credentials need both secrets", () => {
    expect(openskyCreds({})).toBeNull();
    expect(openskyCreds({ OPENSKY_CLIENT_ID: "a", OPENSKY_CLIENT_SECRET: " " })).toBeNull();
    expect(openskyCreds({ OPENSKY_CLIENT_ID: "a", OPENSKY_CLIENT_SECRET: "b" })).toEqual({
      clientId: "a",
      clientSecret: "b",
    });
  });
});

describe("OpenSky client", () => {
  const creds = { clientId: "id", clientSecret: "secret" };
  it("parses the path: metres to feet, skips ground and empty positions", () => {
    expect(
      parseOpenSkyPath({
        path: [
          [1000, 52.1, 4.5, 3048, 260, false],
          [1100, null, 4.5, 3048, 260, false],
          [1200, 51.5, -0.4, 0, 90, true],
          [1300, 51.9, 2.1, null, 260, false],
        ],
      }),
    ).toEqual([
      { at: 1000, lat: 52.1, lon: 4.5, altFt: 10000 },
      { at: 1300, lat: 51.9, lon: 2.1, altFt: null },
    ]);
    expect(parseOpenSkyPath(null)).toEqual([]);
  });

  it("gets a token, then the track, naming the app", async () => {
    const seen: { url: string; init?: RequestInit }[] = [];
    const fetchFn = (async (url: string, init?: RequestInit) => {
      seen.push({ url, ...(init ? { init } : {}) });
      if (url === OPENSKY_TOKEN_URL)
        return Response.json({ access_token: "tok", expires_in: 1800 });
      return Response.json({ icao24: "484506", path: [[1000, 52, 4, 1000, 0, false]] });
    }) as typeof fetch;
    const res = await fetchOpenSkyTrack(creds, "484506", 1234, { userAgent: "LF test", fetchFn });
    expect(res.ok && res.fixes).toHaveLength(1);
    expect(res.requests).toBe(2);
    expect(String(seen[0]?.init?.body)).toContain("grant_type=client_credentials");
    expect(seen[1]?.url).toBe("https://opensky-network.org/api/tracks/all?icao24=484506&time=1234");
    const h = new Headers(seen[1]?.init?.headers);
    expect(h.get("Authorization")).toBe("Bearer tok");
    expect(h.get("User-Agent")).toBe("LF test");
  });

  it("a failed token stops after one request; 404 is an empty track; a throw is a network error", async () => {
    const bad = (async () => new Response("no", { status: 401 })) as unknown as typeof fetch;
    const r1 = await fetchOpenSkyTrack(creds, "a", 1, { userAgent: "x", fetchFn: bad });
    expect(r1).toMatchObject({ ok: false, error: "auth", requests: 1 });
    let n = 0;
    const notFound = (async () =>
      n++ === 0
        ? Response.json({ access_token: "t" })
        : new Response(null, { status: 404 })) as unknown as typeof fetch;
    const r2 = await fetchOpenSkyTrack(creds, "a", 1, { userAgent: "x", fetchFn: notFound });
    expect(r2).toMatchObject({ ok: true, fixes: [], requests: 2 });
    const boom = (async () => {
      throw new Error("down");
    }) as unknown as typeof fetch;
    const r3 = await fetchOpenSkyTrack(creds, "a", 1, { userAgent: "x", fetchFn: boom });
    expect(r3).toMatchObject({ ok: false, error: "network" });
  });
});
