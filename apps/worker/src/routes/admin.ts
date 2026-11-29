import type { Overview } from "@jetward/core";
import { z } from "zod";
import { type AdsbHealth, initialHealth } from "../adsb/health.ts";
import { newApp } from "../app.ts";
import { requireOwner } from "../auth/session.ts";
import { setState } from "../lib/state.ts";
import { DAY, nowSec, parseJson, periodOf } from "../lib/util.ts";
import { budgetOf, readBudget, USAGE_SQL } from "../poll/budget.ts";

/** Admin page API. Owner only; invites live in routes/auth.ts. */
export const admin = newApp();

admin.get("/admin/overview", requireOwner, async (c) => {
  const db = c.var.db;
  const now = nowSec();
  const period = periodOf(now);
  const [usageRes, stateRes] = await db.batch([
    db.stmt(USAGE_SQL, period),
    db.stmt("SELECT key, value FROM app_state WHERE key IN ('budget', 'adsb', 'polling_paused')"),
  ]);
  const used = (usageRes?.results[0] as { units: number } | undefined)?.units ?? 0;
  const state = new Map(
    ((stateRes?.results ?? []) as { key: string; value: string }[]).map((r) => [r.key, r.value]),
  );
  const budget = budgetOf(period, used, parseJson(state.get("budget"), {}));
  const adsb = parseJson<AdsbHealth>(state.get("adsb"), initialHealth());
  const paused = parseJson(state.get("polling_paused"), false);
  const [perUser, polls, failing, devices, users, errors, notices] = await Promise.all([
    db.all<Overview["perUser"][number]>(
      `SELECT u.id AS userId, u.first_name AS firstName, c.units, c.calls
         FROM usage_counter c JOIN user u ON u.id = c.user_id
         WHERE c.period = ? AND c.user_id <> '*' ORDER BY c.units DESC`,
      budget.period,
    ),
    db.all<Overview["polls"][number]>(
      `SELECT p.id, p.at, p.flight_id AS flightId, f.canonical_key AS flight, p.kind, p.units,
           p.http_status AS httpStatus, p.ms, p.note
         FROM poll_log p LEFT JOIN flight f ON f.id = p.flight_id
         ORDER BY p.id DESC LIMIT 100`,
    ),
    db.all<Overview["failing"][number]>(
      `SELECT id, canonical_key AS key, operating_carrier AS carrier, flight_number AS number,
           dep_date AS depDate, origin_iata AS origin, dest_iata AS dest, status,
           poll_fail_count AS failCount, last_error AS lastError, last_polled_at AS lastPolledAt,
           next_poll_at AS nextPollAt
         FROM flight
         WHERE manual_owner_id IS NULL AND (poll_fail_count > 0 OR last_error IS NOT NULL)
           AND COALESCE(arr_gate_act, arr_rwy_act, arr_gate_est, arr_gate_sched, dep_gate_est,
                        dep_gate_sched, dep_rwy_sched, created_at) > ?
         ORDER BY poll_fail_count DESC, updated_at DESC LIMIT 50`,
      now - DAY,
    ),
    db.all<Overview["devices"][number]>(
      `SELECT d.id, u.first_name AS firstName, d.label, d.muted, d.last_seen_at AS lastSeenAt,
           d.last_ok_at AS lastOkAt, d.last_410_at AS last410At, d.fail_count AS failCount,
           d.last_error AS lastError
         FROM device d JOIN user u ON u.id = d.user_id
         ORDER BY u.first_name, d.created_at`,
    ),
    db.all<Overview["users"][number]>(
      `SELECT u.id, u.first_name AS firstName, u.email, u.role, u.last_seen_at AS lastSeenAt,
           (SELECT COUNT(*) FROM user_flight uf WHERE uf.user_id = u.id) AS flightCount
         FROM user u WHERE u.deleted_at IS NULL ORDER BY u.created_at`,
    ),
    db.all<Overview["errors"][number]>(
      "SELECT id, at, source, message, detail_json AS detail FROM error_log ORDER BY id DESC LIMIT 50",
    ),
    db.all<Overview["notices"][number]>(
      `SELECT id, kind, summary, created_at AS at, push_status AS pushStatus
         FROM flight_event WHERE flight_id = 'admin' ORDER BY id DESC LIMIT 20`,
    ),
  ]);
  const overview: Overview = {
    now,
    budget: {
      period: budget.period,
      used: budget.used,
      left: Math.max(0, budget.limit - budget.used),
      limit: budget.limit,
      pct: budget.pct,
      mode: budget.mode,
    },
    perUser,
    adsb,
    pollingPaused: paused,
    polls,
    failing,
    devices,
    users,
    errors,
    notices,
  };
  return c.json(overview);
});

const pollingBody = z.object({ paused: z.boolean() });

admin.post("/admin/polling", requireOwner, async (c) => {
  const parsed = pollingBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "bad_request" }, 400);
  await setState(c.var.db, "polling_paused", parsed.data.paused, nowSec());
  return c.json({ paused: parsed.data.paused });
});

const budgetBody = z.object({ limit: z.number().int().min(0).max(1_000_000) });

admin.post("/admin/budget", requireOwner, async (c) => {
  const parsed = budgetBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "bad_request" }, 400);
  const now = nowSec();
  await setState(c.var.db, "budget", { limit: parsed.data.limit }, now);
  const b = await readBudget(c.var.db, now);
  return c.json({ limit: b.limit, mode: b.mode });
});

admin.post("/admin/adsb/reset", requireOwner, async (c) => {
  await setState(c.var.db, "adsb", initialHealth(), nowSec());
  return c.json({ ok: true });
});
