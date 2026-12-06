/**
 * LOCAL-ONLY dev entry for browser checks (never deployed; wrangler.jsonc `main` stays src/index.ts).
 * Run: `pnpm --filter @jetward/worker dev:fake` (wrangler dev with this file as the entry).
 * - A demo flight provider (no AeroDataBox units) and an empty ADS-B source (no external calls).
 * - GET /api/dev/login?name=Ada signs in as an existing user (or creates one) and sets the
 *   session cookie, because passkeys can't be scripted in a test browser. `pnpm demo:seed` creates
 *   the demo traveller Ada, her friends and ~15 flights first (dev/demo-seed.ts).
 * Refuses to run unless ENVIRONMENT is "local".
 */
import { type FlightState, zonedToUtc } from "@jetward/core";
import { SESSION_COOKIE, SESSION_TTL } from "../src/auth/session.ts";
import { setTestDeps } from "../src/deps.ts";
import type { Env } from "../src/env.ts";
import worker from "../src/index.ts";
import { randomToken, sha256 } from "../src/lib/util.ts";
import type { FlightProvider, ProviderFlight, ProviderResult } from "../src/provider/types.ts";

type Route = {
  o: [string, string, string, number, number];
  d: [string, string, string, number, number];
  dep: string;
  mins: number;
  km: number;
};
const ROUTES = {
  default: {
    o: ["AMS", "EHAM", "Europe/Amsterdam", 52.3086, 4.7639],
    d: ["LHR", "EGLL", "Europe/London", 51.47, -0.4543],
    dep: "14:20",
    mins: 75,
    km: 370,
  },
  long: {
    o: ["AMS", "EHAM", "Europe/Amsterdam", 52.3086, 4.7639],
    d: ["PEK", "ZBAA", "Asia/Shanghai", 40.0799, 116.6031],
    dep: "17:35",
    mins: 600,
    km: 7820,
  },
} satisfies Record<string, Route>;

/*
 * Demo states for the pass and row checks, picked by flight number:
 * - 800–999: AMS–PEK (long haul); otherwise AMS–LHR. 898 leaves at 23:30 (in the air overnight);
 *   the state numbers below get their own departure times, so they never merge with another
 *   number as one physical flight.
 * - 555: 45 min late, gate F04 · 666: cancelled · 444: diverted to BRU.
 * - Gate E19 from 6 h before departure; actual times (and arrival gate and belt) once their
 *   moment has passed, as a live provider would report them.
 */
function demoFlight(carrier: string, number: string, depDate: string): ProviderFlight {
  const r = Number(number) >= 800 && Number(number) < 1000 ? ROUTES.long : ROUTES.default;
  const own: Record<string, string> = {
    "898": "23:30",
    "555": "15:40",
    "666": "09:10",
    "444": "08:05",
  };
  const dep = zonedToUtc(depDate, own[number] ?? r.dep, r.o[2]);
  const arr = dep + r.mins * 60;
  const now = Math.floor(Date.now() / 1000);
  const late = number === "555" ? 45 * 60 : 0;
  const actual = (t: number) => (t + late <= now ? t + late : null);
  const est = (t: number) => (late ? t + late : null);
  const cancelled = number === "666";
  const live = !cancelled;
  const state: FlightState = {
    status: cancelled ? "cancelled" : number === "444" ? "diverted" : "scheduled",
    times: {
      gateDep: { scheduled: dep, estimated: est(dep), actual: live ? actual(dep + 240) : null },
      rwyDep: {
        scheduled: dep + 900,
        estimated: est(dep + 900),
        actual: live ? actual(dep + 960) : null,
      },
      rwyArr: {
        scheduled: arr - 600,
        estimated: est(arr - 600),
        actual: live ? actual(arr - 660) : null,
      },
      gateArr: { scheduled: arr, estimated: est(arr), actual: live ? actual(arr - 240) : null },
    },
    depTerminal: "2",
    depGate: number === "555" ? "F04" : dep - now < 6 * 3600 && !cancelled ? "E19" : null,
    arrTerminal: live && arr - 660 <= now ? "3" : null,
    arrGate: live && arr - 660 <= now ? "D7" : null,
    arrBelt: live && arr - 240 <= now ? "7" : null,
    aircraftType: r === ROUTES.long ? "B77W" : "E190",
    tail: r === ROUTES.long ? "PH-BVA" : "PH-EZA",
  };
  const ap = (a: Route["o"]) => ({
    iata: a[0],
    icao: a[1],
    name: null,
    tz: a[2],
    lat: a[3],
    lon: a[4],
  });
  return {
    operatingCarrier: carrier,
    flightNumber: number,
    airlineIcao: null,
    callsign: null,
    marketedAs: null,
    depDate,
    origin: ap(r.o),
    dest: ap(r.d),
    state,
    divertedTo: number === "444" ? "BRU" : null,
    distanceKm: r.km,
  };
}

const ok = <T>(data: T, endpoint: string): ProviderResult<T> => ({
  ok: true,
  data,
  status: 200,
  units: 2,
  ms: 1,
  endpoint,
  raw: "{}",
});

const demoProvider: FlightProvider = {
  name: "demo",
  unitCost: { lookup: 2, byRegistration: 2 },
  async lookup(carrier, number, depDate) {
    // "XX0" = not found, so the error path can be checked too.
    if (number === "0")
      return {
        ok: false,
        error: "not_found",
        status: 404,
        units: 2,
        ms: 1,
        endpoint: "/demo",
        raw: null,
      };
    return ok([demoFlight(carrier, number, depDate)], "/demo");
  },
  byRegistrationRequests: () => 1,
  async byRegistration() {
    return ok([], "/demo/reg");
  },
};

setTestDeps({
  provider: demoProvider,
  adsb: async () => ({ ok: true, status: 200, ms: 1, aircraft: [], endpoint: "/demo", raw: "" }),
});

async function devLogin(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  const name = url.searchParams.get("name") ?? "Ada";
  const role = url.searchParams.get("role") === "member" ? "member" : "owner";
  const now = Math.floor(Date.now() / 1000);
  const existing = await env.DB.prepare(
    "SELECT id FROM user WHERE first_name = ? AND deleted_at IS NULL",
  )
    .bind(name)
    .first<{ id: string }>();
  const userId = existing?.id ?? `dev-${name.toLowerCase()}`;
  if (!existing) {
    await env.DB.prepare("INSERT INTO user (id, first_name, role, created_at) VALUES (?, ?, ?, ?)")
      .bind(userId, name, role, now)
      .run();
  }
  const token = randomToken(32);
  const id = await sha256(token);
  await env.DB.prepare(
    "INSERT INTO session (id, user_id, created_at, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?)",
  )
    .bind(id, userId, now, now + SESSION_TTL, now)
    .run();
  return new Response(null, {
    status: 302,
    headers: {
      Location: "/",
      "Set-Cookie": `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL}`,
    },
  });
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext) {
    if (env.ENVIRONMENT !== "local")
      return new Response("dev entry is local-only", { status: 500 });
    const path = new URL(req.url).pathname;
    if (path === "/api/dev/login") return devLogin(req, env);
    return worker.fetch(req, env, ctx);
  },
  scheduled: worker.scheduled,
} satisfies ExportedHandler<Env>;
