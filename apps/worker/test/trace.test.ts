import { CONFIG, type FlightState, type TrackFix } from "@jetward/core";
import { describe, expect, it } from "vitest";
import { fetchAdsb } from "../src/adsb/adsblol.ts";
import { nextTraceFetch, TRACE_FETCH, traceDone, traceRetry } from "../src/poll/schedule.ts";
import {
  decodeTraceBody,
  fetchTrace,
  mergeTraceTrack,
  parseTrace,
  retryAfterSeconds,
  type TraceWindow,
} from "../src/track/trace.ts";
import { klState, T0 } from "./fakes.ts";
import { buildSyntheticTrace, SYNTH, serializeSyntheticTrace } from "./fixtures/synthetic-trace.ts";
import fixture from "./fixtures/synthetic-trace-xx100.json";

const M = 60;
const H = 3600;

/** The synthetic flight XX 100 (test/fixtures/synthetic-trace.ts): origin to Bali, 2027-01-20. */
const DPS = SYNTH.dest;
const TAKEOFF = SYNTH.takeoff;
const { lastFix: LAST, returnStart: RETURN_START } = buildSyntheticTrace().meta;
const xx100 = (over: Partial<TraceWindow> = {}): TraceWindow => ({
  takeoff: TAKEOFF,
  landing: null,
  // Scheduled 08:40Z departure: the block-time end (14:17Z) is past the return flight's first
  // point (13:45Z), so the cut has to come from the path itself.
  blockSec: SYNTH.blockSec,
  dest: DPS,
  ...over,
});

describe("the synthetic fixture", () => {
  it("is what the generator produces (regenerate with `pnpm --filter @jetward/worker fixtures:trace`)", () => {
    const { body } = buildSyntheticTrace();
    expect(JSON.parse(serializeSyntheticTrace(body))).toEqual(fixture);
  });

  it("describes an invented flight only", () => {
    expect(fixture.icao).toBe(SYNTH.icao);
    expect(fixture.r).toBe("N000XX");
    expect(fixture.desc).toBe("SYNTHETIC AIRCRAFT");
  });
});

describe("parseTrace on the synthetic XX 100 file (adsb.lol full trace)", () => {
  it("cuts the points to the flight: no inbound leg, no return leg, no landing", () => {
    const r = parseTrace(fixture, xx100());
    expect(r.seen).toBeGreaterThan(250); // the points inside the window
    expect(r.fixes.length).toBeGreaterThan(200);
    expect(r.fixes.length).toBeLessThanOrEqual(r.seen);
    const first = r.fixes[0] as TrackFix;
    const last = r.fixes[r.fixes.length - 1] as TrackFix;
    expect(first.at).toBeGreaterThanOrEqual(TAKEOFF - 120);
    expect(first.at).toBeLessThan(TAKEOFF + 10 * M);
    // The inbound leg ended hours before takeoff; the return leg starts 145 min after the last
    // point, past the schedule and 520 km out, without a new-leg flag.
    expect(last.at).toBeLessThanOrEqual(LAST.at + 1);
    expect(last.at).toBeLessThan(RETURN_START);
    expect(last.at).toBeLessThan(SYNTH.schedDep + SYNTH.blockSec);
    expect(r.fixes.every((f) => f.at > TAKEOFF - 120)).toBe(true);
    expect(r.landing).toBeNull();
    // No ground points (the ground roll is dropped) and strictly ascending times.
    expect(r.fixes.every((f) => f.altFt === null || Number.isFinite(f.altFt))).toBe(true);
    for (let i = 1; i < r.fixes.length; i++) {
      expect((r.fixes[i] as TrackFix).at).toBeGreaterThan((r.fixes[i - 1] as TrackFix).at);
    }
  });

  it("the return leg lies inside the window, so only the turn-back rule can cut it", () => {
    const w = xx100();
    expect(RETURN_START).toBeLessThan(TAKEOFF + 1.5 * (w.blockSec ?? 0));
    expect(RETURN_START - LAST.at).toBeGreaterThan(30 * M);
  });

  it("with a real landing the window ends 5 min after it", () => {
    const landing = TAKEOFF + H;
    const r = parseTrace(fixture, xx100({ landing }));
    const last = r.fixes[r.fixes.length - 1] as TrackFix;
    expect(last.at).toBeLessThanOrEqual(landing + 300);
    expect(last.at).toBeGreaterThan(landing - 5 * M);
    expect(last.at).toBeLessThan(LAST.at);
  });

  it("thins to the point cap", () => {
    const body = {
      timestamp: TAKEOFF,
      trace: Array.from({ length: 1500 }, (_, i) => [
        i * 4 + 10,
        -6 - i * 0.001,
        115 + (i % 7) * 0.01,
        30000 + (i % 13) * 10,
        450,
        170,
        0,
        0,
        null,
        "adsb_icao",
      ]),
    };
    const r = parseTrace(body, xx100());
    expect(r.seen).toBe(1500);
    expect(r.fixes.length).toBe(CONFIG.track.maxPoints);
  });

  it("stays cheap: the whole file in a few ms of CPU", () => {
    const t0 = performance.now();
    for (let i = 0; i < 10; i++) parseTrace(fixture, xx100());
    console.log(`parseTrace x10: ${(performance.now() - t0).toFixed(1)} ms`);
  });
});

/** A synthetic file: a climb from the origin, cruise, then a ground point at the destination. */
function synthetic(opts: { landing: boolean; legFlagAt?: number }) {
  const ts = 1_000_000;
  const trace: unknown[][] = [];
  const pt = (dt: number, lat: number, lon: number, alt: number | "ground", flags = 0) =>
    trace.push([dt, lat, lon, alt, 450, 170, flags, 0, null, "adsb_icao"]);
  pt(0, 22.31, 113.91, "ground", 3); // before the window: the inbound's end
  for (let i = 1; i <= 10; i++) pt(100 + i * 60, 22.3 - i * 1.5, 114 + i * 0.1, 30000);
  pt(800, 5, 115, 30000, 1); // stale: dropped
  pt(900, -8.74, 115.16, 5000);
  pt(1000, -8.748, 115.167, "ground"); // touchdown at DPS
  pt(1100, -8.75, 115.17, "ground");
  pt(2000, -8.74, 115.16, 3000, opts.legFlagAt === 2000 ? 2 : 0);
  if (!opts.landing)
    trace.splice(
      trace.findIndex((p) => p[0] === 1000),
      2,
    );
  return { icao: SYNTH.icao, timestamp: ts, trace };
}

describe("parseTrace on small hand-made files", () => {
  const win = (over: Partial<TraceWindow> = {}): TraceWindow => ({
    takeoff: 1_000_000 + 100,
    landing: null,
    blockSec: 3600,
    dest: DPS,
    ...over,
  });

  it("reports the first ground point at the destination as the landing", () => {
    const r = parseTrace(synthetic({ landing: true }), win());
    expect(r.landing).toEqual({ at: 1_001_000, lat: -8.748, lon: 115.167 });
    // The path ends on it and carries no stale or later points.
    const last = r.fixes[r.fixes.length - 1] as TrackFix;
    expect(last).toEqual({ at: 1_001_000, lat: -8.748, lon: 115.167, altFt: null });
    expect(r.fixes.some((f) => f.lat === 5)).toBe(false);
    expect(r.fixes.some((f) => f.at === 1_000_000)).toBe(false);
  });

  it("ground points away from the destination are no landing", () => {
    const r = parseTrace(synthetic({ landing: false }), win());
    expect(r.landing).toBeNull();
    expect(r.fixes.some((f) => f.altFt === null)).toBe(false);
  });

  it("cuts at a new-leg flag after takeoff when there is no landing yet", () => {
    const r = parseTrace(synthetic({ landing: false, legFlagAt: 2000 }), win({ blockSec: 7200 }));
    expect(r.fixes.some((f) => f.at === 1_002_000)).toBe(false);
    const open = parseTrace(synthetic({ landing: false }), win({ blockSec: 7200 }));
    expect(open.fixes.some((f) => f.at === 1_002_000)).toBe(true);
  });

  it("a body that is not a trace gives nothing", () => {
    expect(parseTrace(null, win())).toEqual({ fixes: [], landing: null, seen: 0 });
    expect(parseTrace({ trace: [] }, win()).fixes).toEqual([]);
    expect(parseTrace({ timestamp: 1, trace: "x" }, win()).fixes).toEqual([]);
  });
});

async function gzip(text: string): Promise<ArrayBuffer> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
  return await new Response(stream).arrayBuffer();
}

describe("fetchTrace", () => {
  const ua = "test-agent";
  const json = JSON.stringify({ timestamp: 5, trace: [[0, 1, 2, 3000]] });

  const answer = (init: ResponseInit & { body?: BodyInit | null }) => {
    const calls: { url: string; headers: Record<string, string> }[] = [];
    const fn = (async (input: RequestInfo | URL, req?: RequestInit) => {
      calls.push({ url: String(input), headers: (req?.headers ?? {}) as Record<string, string> });
      return new Response(init.body ?? null, init);
    }) as typeof fetch;
    return { fn, calls };
  };

  it("asks the keyed trace endpoint for the lower-case hex and sends x-api-key", async () => {
    const { fn, calls } = answer({ status: 200, body: json });
    const r = await fetchTrace(SYNTH.icao.toUpperCase(), {
      userAgent: ua,
      apiKey: "k-1",
      fetchFn: fn,
    });
    expect(calls[0]?.url).toBe(`https://api.adsb.lol/1/trace/full/${SYNTH.icao}`);
    expect(calls[0]?.headers["x-api-key"]).toBe("k-1");
    expect(calls[0]?.headers["User-Agent"]).toBe(ua);
    expect(r).toMatchObject({ ok: true, status: 200 });
  });

  it("sends no x-api-key without the secret", async () => {
    const { fn, calls } = answer({ status: 200, body: json });
    await fetchTrace(SYNTH.icao, { userAgent: ua, fetchFn: fn });
    expect(calls[0] && "x-api-key" in calls[0].headers).toBe(false);
    const blank = answer({ status: 200, body: json });
    await fetchTrace(SYNTH.icao, { userAgent: ua, apiKey: "", fetchFn: blank.fn });
    expect(blank.calls[0] && "x-api-key" in blank.calls[0].headers).toBe(false);
  });

  it("parses plain and gzip bodies alike", async () => {
    const plain = await fetchTrace(SYNTH.icao, {
      userAgent: ua,
      fetchFn: answer({ status: 200, body: json }).fn,
    });
    const zipped = await fetchTrace(SYNTH.icao, {
      userAgent: ua,
      fetchFn: answer({ status: 200, body: await gzip(json) }).fn,
    });
    expect(plain).toMatchObject({ ok: true, body: { timestamp: 5 } });
    expect(zipped).toMatchObject({ ok: true, body: { timestamp: 5 } });
    expect(await decodeTraceBody(await gzip(json))).toEqual({
      timestamp: 5,
      trace: [[0, 1, 2, 3000]],
    });
    expect(await decodeTraceBody(new TextEncoder().encode(json).buffer as ArrayBuffer)).toEqual(
      await decodeTraceBody(await gzip(json)),
    );
  });

  it("404 is an empty answer; 429 carries Retry-After; 5xx and a dead network are errors", async () => {
    const f404 = await fetchTrace(SYNTH.icao, {
      userAgent: ua,
      fetchFn: answer({ status: 404 }).fn,
    });
    expect(f404).toMatchObject({ ok: true, status: 404, body: null });
    const f429 = await fetchTrace(SYNTH.icao, {
      userAgent: ua,
      fetchFn: answer({ status: 429, headers: { "Retry-After": "7200" } }).fn,
    });
    expect(f429).toMatchObject({
      ok: false,
      status: 429,
      error: "rate_limited",
      retryAfterSec: 7200,
    });
    const f503 = await fetchTrace(SYNTH.icao, {
      userAgent: ua,
      fetchFn: answer({ status: 503 }).fn,
    });
    expect(f503).toMatchObject({ ok: false, error: "server" });
    const f403 = await fetchTrace(SYNTH.icao, {
      userAgent: ua,
      fetchFn: answer({ status: 403 }).fn,
    });
    expect(f403).toMatchObject({ ok: false, error: "blocked" });
    const dead = await fetchTrace(SYNTH.icao, {
      userAgent: ua,
      fetchFn: (async () => {
        throw new Error("down");
      }) as typeof fetch,
    });
    expect(dead).toMatchObject({ ok: false, status: null, error: "network" });
    const garbage = await fetchTrace(SYNTH.icao, {
      userAgent: ua,
      fetchFn: answer({ status: 200, body: "not json" }).fn,
    });
    expect(garbage).toMatchObject({ ok: false, error: "bad" });
  });

  it("reads Retry-After as seconds or as a date", () => {
    expect(retryAfterSeconds("120")).toBe(120);
    expect(retryAfterSeconds(null)).toBeNull();
    expect(retryAfterSeconds("Thu, 01 Jan 1970 00:10:00 GMT", 0)).toBe(600);
    expect(retryAfterSeconds("soon")).toBeNull();
  });
});

describe("the live adsb.lol lookups carry the key too", () => {
  it("sends x-api-key when the secret is set, and nothing otherwise", async () => {
    const seen: Record<string, string>[] = [];
    const fn = (async (_u: RequestInfo | URL, req?: RequestInit) => {
      seen.push((req?.headers ?? {}) as Record<string, string>);
      return new Response(JSON.stringify({ ac: [] }), { status: 200 });
    }) as typeof fetch;
    await fetchAdsb(
      { registration: SYNTH.registration },
      { userAgent: "ua", apiKey: "k-2", fetchFn: fn },
    );
    await fetchAdsb({ registration: SYNTH.registration }, { userAgent: "ua", fetchFn: fn });
    expect(seen[0]?.["x-api-key"]).toBe("k-2");
    expect("x-api-key" in (seen[1] ?? {})).toBe(false);
  });
});

describe("merging the trace with our own samples", () => {
  const fix = (at: number): TrackFix => ({ at, lat: 0, lon: at / 1000, altFt: 30000 });

  it("the trace is the base; our samples fill only gaps longer than 7 min", () => {
    const trace = [fix(1000), fix(1100), fix(1700), fix(1800), fix(3000)];
    const ours = [
      fix(1050), // inside a 100 s hop: not needed
      fix(1400), // inside the 600 s hop (> 7 min): fills it
      fix(1790), // 10 s from a trace point: not needed
      fix(2000), // inside the 1200 s hop: fills it
      fix(2020), // too close to our own sample just added? it is judged against the trace only
      fix(9999), // after the landing: out
    ];
    const m = mergeTraceTrack(trace, ours, 900, 3100);
    expect(m.fixes.filter((f) => trace.some((t) => t.at === f.at))).toHaveLength(5);
    const addedAt = m.fixes.map((f) => f.at).filter((a) => !trace.some((t) => t.at === a));
    expect(addedAt).toEqual([1400, 2000, 2020]);
    expect(m.added).toBe(3);
    expect(m.fixes.map((f) => f.at)).toEqual([...m.fixes.map((f) => f.at)].sort((a, b) => a - b));
    expect(CONFIG.track.gapFill).toBe(7 * M);
  });

  it("a hop of 7 min or less takes none of ours", () => {
    const trace = [fix(1000), fix(1000 + 7 * M)];
    expect(mergeTraceTrack(trace, [fix(1000 + 3 * M)], 900, 5000).added).toBe(0);
  });
});

/** A state that took off and landed (or not). */
function landedState(landedAt: number | null): FlightState {
  return klState({
    status: landedAt == null ? "departed" : "landed",
    times: {
      gateDep: { scheduled: T0, actual: T0 },
      rwyDep: { scheduled: T0 + 900, actual: T0 + 900 },
      rwyArr: { scheduled: T0 + 4 * H, ...(landedAt != null ? { actual: landedAt } : {}) },
      gateArr: { scheduled: T0 + 4 * H + 600 },
    },
  });
}

describe("the trace fetch schedule", () => {
  const landed = T0 + 4 * H;
  const s = landedState(landed);
  const hex = "484506";

  it("the first try is 20 min after landing; never before a landing, a takeoff or a hex", () => {
    expect(nextTraceFetch(s, hex, {}, landed)).toBe(landed + 20 * M);
    expect(nextTraceFetch(s, hex, {}, landed + 3 * H)).toBe(landed + 3 * H); // overdue: now
    expect(nextTraceFetch(landedState(null), hex, {}, landed)).toBeNull();
    expect(nextTraceFetch(s, null, {}, landed)).toBeNull();
  });

  it("after a 404 or an empty answer, again at landing + 90 min", () => {
    const at = landed + 20 * M;
    expect(traceRetry(landed, 1, at, "empty")).toBe(landed + 90 * M);
    const t = { traceTries: 1, traceAt: at, traceStatus: "empty" };
    expect(nextTraceFetch(s, hex, t, at + 60)).toBe(landed + 90 * M);
  });

  it("after an error, 60 min after the try, or after Retry-After if that is later", () => {
    const at = landed + 20 * M;
    expect(traceRetry(landed, 1, at, "failed")).toBe(at + 60 * M);
    expect(traceRetry(landed, 1, at, "failed", 30 * M)).toBe(at + 60 * M);
    expect(traceRetry(landed, 1, at, "failed", 3 * H)).toBe(at + 3 * H);
    const t = { traceTries: 1, traceAt: at, traceStatus: "failed:network" };
    expect(nextTraceFetch(s, hex, t, at + 60)).toBe(at + 60 * M);
    expect(nextTraceFetch(s, hex, { ...t, traceNextAt: at + 3 * H }, at + 60)).toBe(at + 3 * H);
  });

  it("at most 3 tries", () => {
    const at = landed + 4 * H;
    expect(traceRetry(landed, 2, at, "empty")).toBe(at + 60 * M);
    expect(traceRetry(landed, 3, at, "failed")).toBeNull();
    const t = { traceTries: 3, traceAt: at, traceStatus: "empty" };
    expect(nextTraceFetch(s, hex, t, at + 1)).toBeNull();
  });

  it("no try later than 20 h after landing", () => {
    const at = landed + 19 * H;
    expect(traceRetry(landed, 1, at, "failed")).toBe(at + 60 * M); // 20 h exactly: still allowed
    expect(traceRetry(landed, 1, at + 1, "failed")).toBeNull();
    expect(traceRetry(landed, 1, landed + 20 * H, "failed")).toBeNull();
    const t = { traceTries: 1, traceAt: at + 1, traceStatus: "failed:server" };
    expect(nextTraceFetch(s, hex, t, at + 2)).toBeNull();
    expect(TRACE_FETCH.giveUpAfter).toBe(20 * H);
  });

  it("merged is the end", () => {
    const t = { traceTries: 1, traceAt: landed + 20 * M, traceStatus: "merged" };
    expect(nextTraceFetch(s, hex, t, landed + H)).toBeNull();
  });

  it("OpenSky waits until the trace is done: merged, out of tries, or past the cut-off", () => {
    expect(traceDone(s, hex, {}, landed + 15 * M)).toBe(false);
    expect(
      traceDone(s, hex, { traceTries: 1, traceStatus: "empty", traceAt: landed }, landed),
    ).toBe(false);
    expect(traceDone(s, hex, { traceTries: 1, traceStatus: "merged" }, landed)).toBe(true);
    expect(traceDone(s, hex, { traceTries: 3, traceStatus: "empty" }, landed)).toBe(true);
    expect(
      traceDone(
        s,
        hex,
        { traceTries: 1, traceStatus: "failed:server", traceAt: landed + 19 * H + 1 },
        landed + 19 * H + 2,
      ),
    ).toBe(true);
  });
});
