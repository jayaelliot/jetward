import {
  BOOKING_FIELDS,
  type BookingField,
  bestTime,
  CHECK_NOW,
  distanceKm,
  type FlightView,
  formatFlightNumber,
  isIsoDate,
  localDate,
  parseFlightNumber,
} from "@jetward/core";
import { z } from "zod";
import { newApp } from "../app.ts";
import { me, requireUser } from "../auth/session.ts";
import { getProvider } from "../deps.ts";
import {
  adsbOf,
  type FlightRow,
  inboundOf,
  labelOf,
  stateOf,
  upsertFromProvider,
} from "../flights/service.ts";
import type { Db } from "../lib/db.ts";
import { newId, nowSec, parseJson } from "../lib/util.ts";
import { mayCall, readBudget } from "../poll/budget.ts";
import { recordCall, scheduleFlight } from "../poll/record.ts";
import { type TrackCols, viewTrack } from "../track/track.ts";

/**
 * Flights API: add by number + date, follow, manual entry, booking fields,
 * remove, check now. The server side of these sits next to the poller because
 * it shares the budget and schedule; the screens are in apps/web.
 */
interface LinkRow {
  role: "traveller" | "follower";
  marketing_carrier: string | null;
  marketing_number: string | null;
  seat: string | null;
  cabin: string | null;
  reason: string | null;
  notes: string | null;
  pnr: string | null;
  rev: number;
  field_times_json: string;
  created_at: number;
}

function toView(f: FlightRow & TrackCols, l: LinkRow): FlightView {
  const track = viewTrack(f);
  const adsb = adsbOf(f);
  const inbound = inboundOf(f);
  const marketing =
    l.marketing_carrier && l.marketing_number
      ? formatFlightNumber({ carrier: l.marketing_carrier, number: l.marketing_number })
      : null;
  return {
    id: f.id,
    etag: `${f.rev}.${l.rev}`,
    label: labelOf(f),
    marketing: marketing && marketing !== labelOf(f) ? marketing : null,
    carrier: f.operating_carrier,
    number: f.flight_number,
    depDate: f.dep_date,
    origin: { iata: f.origin_iata, tz: f.origin_tz, lat: f.origin_lat, lon: f.origin_lon },
    dest: { iata: f.dest_iata, tz: f.dest_tz, lat: f.dest_lat, lon: f.dest_lon },
    state: stateOf(f),
    divertedTo: f.diverted_to,
    distanceKm: f.distance_km,
    inbound: inbound
      ? { flight: inbound.flight, origin: inbound.origin, status: inbound.status, arr: inbound.arr }
      : null,
    adsb:
      adsb.takeoffAt || adsb.landedAt || adsb.lastFix
        ? {
            takeoffAt: adsb.takeoffAt ?? null,
            landedAt: adsb.landedAt ?? null,
            lastFix: adsb.lastFix ?? null,
          }
        : null,
    ...(adsb.landedEstimated && f.arr_rwy_act === adsb.landedAt ? { landingEstimated: true } : {}),
    ...(track ? { track } : {}),
    lastCheckedAt: f.last_polled_at,
    checkNowAt: f.check_now_at,
    manual: f.manual_owner_id != null,
    role: l.role,
    booking: { seat: l.seat, cabin: l.cabin, reason: l.reason, notes: l.notes, pnr: l.pnr },
    fieldTimes: parseJson(l.field_times_json, {}),
    createdAt: l.created_at,
  };
}

const LINK_COLS =
  "uf.role, uf.marketing_carrier, uf.marketing_number, uf.seat, uf.cabin, uf.reason, uf.notes, uf.pnr, uf.rev, uf.field_times_json, uf.created_at";

const TRACK_COLS = "t.t0 AS track_t0, t.points AS track_points, t.source AS track_source";

export async function viewsFor(
  db: Db,
  userId: string,
  flightIds?: string[],
): Promise<FlightView[]> {
  const filter = flightIds ? `AND f.id IN (${flightIds.map(() => "?").join(",")})` : "";
  if (flightIds && flightIds.length === 0) return [];
  // The recorded path rides along: one query, no row for flights without one.
  const rows = await db.all<FlightRow & TrackCols & LinkRow & { link_created_at: number }>(
    `SELECT f.*, ${LINK_COLS}, uf.created_at AS link_created_at, ${TRACK_COLS} FROM user_flight uf
     JOIN flight f ON f.id = uf.flight_id LEFT JOIN flight_track t ON t.flight_id = f.id
     WHERE uf.user_id = ? ${filter}`,
    userId,
    ...(flightIds ?? []),
  );
  return rows.map((r) => toView(r, { ...r, created_at: r.link_created_at }));
}

export const flights = newApp();
flights.use("/flights/*", requireUser);
flights.use("/flights", requireUser);

const lookupBody = z.object({ query: z.string().min(2).max(20), date: z.string() });

/** Candidates for "KL 1521" on a date. One provider lookup (2 units), reused if fresh. */
flights.post("/flights/lookup", async (c) => {
  const p = lookupBody.safeParse(await c.req.json().catch(() => null));
  if (!p.success || !isIsoDate(p.data.date)) return c.json({ error: "bad_request" }, 400);
  const fn = parseFlightNumber(p.data.query);
  if (!fn) return c.json({ error: "not_a_flight_number" }, 400);
  const db = c.var.db;
  const user = me(c);
  const now = nowSec();

  // One flight row serves everyone: reuse a row polled in the last 6 h instead of spending units.
  let rows = await db.all<FlightRow>(
    `SELECT * FROM flight WHERE manual_owner_id IS NULL AND operating_carrier = ? AND flight_number = ?
       AND dep_date = ? AND last_polled_at > ?`,
    fn.carrier,
    fn.number,
    p.data.date,
    now - 6 * 3600,
  );
  let marketedAs: { carrier: string; number: string } | null = null;
  if (rows.length === 0) {
    const provider = getProvider(c.env);
    if (!provider) return c.json({ error: "provider_unavailable" }, 503);
    const budget = await readBudget(db, now);
    if (!mayCall(budget, provider.unitCost.lookup, "add", null)) {
      return c.json({ error: "budget_exhausted" }, 503);
    }
    db.meter.spend(1); // the provider fetch (lib/meter.ts)
    const res = await provider.lookup(fn.carrier, fn.number, p.data.date);
    await recordCall(db, budget, null, "add", res, now, user.id);
    if (!res.ok) {
      return c.json(
        { error: res.error === "not_found" ? "not_found" : "provider_error" },
        res.error === "not_found" ? 404 : 502,
      );
    }
    rows = [];
    for (const leg of res.data) {
      const up = await upsertFromProvider(db, leg, now);
      rows.push(up.row);
      if (leg.marketedAs) marketedAs = leg.marketedAs;
    }
  }
  const mine = new Set(
    (
      await db.all<{ flight_id: string }>(
        "SELECT flight_id FROM user_flight WHERE user_id = ?",
        user.id,
      )
    ).map((r) => r.flight_id),
  );
  const today = localDate(now, rows[0]?.origin_tz ?? "UTC");
  return c.json({
    marketedAs,
    candidates: rows.map((f) => ({
      id: f.id,
      label: labelOf(f),
      origin: f.origin_iata,
      dest: f.dest_iata,
      depDate: f.dep_date,
      dep: bestTime(stateOf(f).times.gateDep),
      originTz: f.origin_tz,
      status: f.status,
      warnings: [
        ...(mine.has(f.id) ? ["duplicate"] : []),
        ...(f.dep_date < today ? ["past_date"] : []),
      ],
    })),
  });
});

const addBody = z.object({
  flightId: z.string(),
  role: z.enum(["traveller", "follower"]),
  marketing: z.object({ carrier: z.string().max(3), number: z.string().max(5) }).optional(),
});

/** Links a looked-up flight to the user (traveller or follower) and starts polling it. */
flights.post("/flights", async (c) => {
  const p = addBody.safeParse(await c.req.json().catch(() => null));
  if (!p.success) return c.json({ error: "bad_request" }, 400);
  const db = c.var.db;
  const user = me(c);
  const now = nowSec();
  const f = await db.first<FlightRow>(
    "SELECT * FROM flight WHERE id = ? AND manual_owner_id IS NULL",
    p.data.flightId,
  );
  if (!f) return c.json({ error: "not_found" }, 404);
  await db.run(
    `INSERT INTO user_flight (id, user_id, flight_id, role, marketing_carrier, marketing_number, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(user_id, flight_id) DO UPDATE SET role = excluded.role, updated_at = excluded.updated_at, rev = rev + 1`,
    newId(),
    user.id,
    f.id,
    p.data.role,
    p.data.marketing?.carrier.toUpperCase() ?? null,
    p.data.marketing?.number ?? null,
    now,
    now,
  );
  if (f.next_poll_at == null && f.next_adsb_at == null) await scheduleFlight(db, f, now);
  const [view] = await viewsFor(db, user.id, [f.id]);
  return c.json({ flight: view });
});

const hhmm = z.string().regex(/^\d{2}:\d{2}$/);
const airport = z.object({
  iata: z.string().regex(/^[A-Z0-9]{3}$/),
  tz: z.string().min(3).max(64),
  lat: z.number().min(-90).max(90).nullable(),
  lon: z.number().min(-180).max(180).nullable(),
});
const manualBody = z.object({
  carrier: z.string().max(3).optional(),
  number: z.string().max(5).optional(),
  date: z.string(),
  origin: airport,
  dest: airport,
  /** UTC instants computed on the device from local times (core zonedToUtc). */
  dep: z.number().int(),
  arr: z.number().int(),
  depLocal: hhmm.optional(),
  aircraftType: z.string().max(20).optional(),
  tail: z.string().max(12).optional(),
});

/** Manual flight: a private row, never polled. Distance from airport coordinates. */
flights.post("/flights/manual", async (c) => {
  const p = manualBody.safeParse(await c.req.json().catch(() => null));
  if (!p.success || !isIsoDate(p.data.date) || p.data.arr <= p.data.dep) {
    return c.json({ error: "bad_request" }, 400);
  }
  const b = p.data;
  const db = c.var.db;
  const user = me(c);
  const now = nowSec();
  const id = newId();
  const km =
    b.origin.lat != null && b.origin.lon != null && b.dest.lat != null && b.dest.lon != null
      ? Math.round(
          distanceKm(
            { lat: b.origin.lat, lon: b.origin.lon },
            { lat: b.dest.lat, lon: b.dest.lon },
          ),
        )
      : null;
  const status = b.arr < now ? "arrived" : "scheduled";
  await db.batch([
    db.stmt(
      `INSERT INTO flight (id, canonical_key, operating_carrier, flight_number, dep_date, origin_iata, dest_iata,
         origin_tz, dest_tz, status, dep_gate_first, dep_gate_sched, arr_gate_first, arr_gate_sched,
         origin_lat, origin_lon, dest_lat, dest_lon, distance_km, aircraft_type, tail, manual_owner_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      `manual:${id}`,
      (b.carrier ?? "").toUpperCase(),
      b.number ?? "",
      b.date,
      b.origin.iata,
      b.dest.iata,
      b.origin.tz,
      b.dest.tz,
      status,
      b.dep,
      b.dep,
      b.arr,
      b.arr,
      b.origin.lat,
      b.origin.lon,
      b.dest.lat,
      b.dest.lon,
      km,
      b.aircraftType ?? null,
      b.tail ?? null,
      user.id,
      now,
      now,
    ),
    db.stmt(
      "INSERT INTO user_flight (id, user_id, flight_id, role, created_at, updated_at) VALUES (?, ?, ?, 'traveller', ?, ?)",
      newId(),
      user.id,
      id,
      now,
      now,
    ),
  ]);
  const [view] = await viewsFor(db, user.id, [id]);
  return c.json({ flight: view });
});

const patchBody = z.object({
  fields: z.record(z.string(), z.string().max(2000).nullable()),
  /** Client edit times (epoch ms) per field; last write wins per field. */
  times: z.record(z.string(), z.number()).optional(),
  role: z.enum(["traveller", "follower"]).optional(),
});

/** Booking fields, private to the user. Used directly and by the offline outbox. */
flights.patch("/flights/:id", async (c) => {
  const p = patchBody.safeParse(await c.req.json().catch(() => null));
  if (!p.success) return c.json({ error: "bad_request" }, 400);
  const db = c.var.db;
  const user = me(c);
  const link = await db.first<{ field_times_json: string }>(
    "SELECT field_times_json FROM user_flight WHERE user_id = ? AND flight_id = ?",
    user.id,
    c.req.param("id"),
  );
  if (!link) return c.json({ error: "not_found" }, 404);
  const stored = parseJson<Record<string, number>>(link.field_times_json, {});
  const nowMs = Date.now();
  const sets: string[] = [];
  const args: (string | number | null)[] = [];
  const applied: string[] = [];
  for (const [k, v] of Object.entries(p.data.fields)) {
    if (!(BOOKING_FIELDS as readonly string[]).includes(k)) continue;
    // Never trust a client clock beyond "now": a skewed device can't win every future edit.
    const t = Math.min(p.data.times?.[k] ?? nowMs, nowMs);
    if ((stored[k] ?? 0) > t) continue; // a newer edit already landed
    stored[k as BookingField] = t;
    sets.push(`${k} = ?`);
    args.push(v === "" ? null : v);
    applied.push(k);
  }
  if (p.data.role) {
    sets.push("role = ?");
    args.push(p.data.role);
  }
  if (sets.length) {
    sets.push("field_times_json = ?", "rev = rev + 1", "updated_at = ?");
    args.push(JSON.stringify(stored), nowSec());
    await db.run(
      `UPDATE user_flight SET ${sets.join(", ")} WHERE user_id = ? AND flight_id = ?`,
      ...args,
      user.id,
      c.req.param("id"),
    );
  }
  const [view] = await viewsFor(db, user.id, [c.req.param("id")]);
  return c.json({ flight: view, applied });
});

/** Removes the user's link. A manual flight goes with it; shared rows are left to the purge. */
flights.delete("/flights/:id", async (c) => {
  const db = c.var.db;
  const user = me(c);
  const id = c.req.param("id");
  await db.batch([
    db.stmt("DELETE FROM user_flight WHERE user_id = ? AND flight_id = ?", user.id, id),
    db.stmt("DELETE FROM flight WHERE id = ? AND manual_owner_id = ?", id, user.id),
  ]);
  return c.json({ ok: true });
});

/** "Check now": a real refresh, ≤ 1 per 15 min per flight, only within 6 h of departure. */
flights.post("/flights/:id/check-now", async (c) => {
  const db = c.var.db;
  const user = me(c);
  const now = nowSec();
  const f = await db.first<FlightRow>(
    `SELECT f.* FROM flight f JOIN user_flight uf ON uf.flight_id = f.id
     WHERE f.id = ? AND uf.user_id = ? AND f.manual_owner_id IS NULL`,
    c.req.param("id"),
    user.id,
  );
  if (!f) return c.json({ error: "not_found" }, 404);
  const s = stateOf(f);
  const dep = bestTime(s.times.gateDep);
  const arr = bestTime(s.times.gateArr);
  const active = dep != null && dep - now <= CHECK_NOW.window && (arr ?? dep) + 3600 > now;
  if (!active) return c.json({ error: "outside_window" }, 409);
  const last = Math.max(f.check_now_at ?? 0, f.last_polled_at ?? 0);
  if (now - last < CHECK_NOW.minGap) {
    return c.json({ error: "too_soon", retryAt: last + CHECK_NOW.minGap }, 429);
  }
  const provider = getProvider(c.env);
  if (!provider) return c.json({ error: "provider_unavailable" }, 503);
  const budget = await readBudget(db, now);
  if (!mayCall(budget, provider.unitCost.lookup, "check_now", dep - now)) {
    return c.json({ error: "budget_low" }, 503);
  }
  await db.run("UPDATE flight SET check_now_at = ? WHERE id = ?", now, f.id);
  db.meter.spend(1); // the provider fetch (lib/meter.ts)
  const res = await provider.lookup(f.operating_carrier, f.flight_number, f.dep_date);
  await recordCall(db, budget, f, "check_now", res, now, user.id);
  if (res.ok) {
    const leg = res.data.find((l) => l.origin.iata === f.origin_iata) ?? res.data[0];
    if (leg) await upsertFromProvider(db, leg, now, f);
    // Alerts for what it found go out on the next tick (same rules as any poll).
    await db.run(
      "UPDATE flight SET next_poll_at = MIN(COALESCE(next_poll_at, ?), ?) WHERE id = ?",
      now,
      now,
      f.id,
    );
  }
  const [view] = await viewsFor(db, user.id, [f.id]);
  return c.json({ flight: view, ok: res.ok });
});
