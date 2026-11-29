import { newApp } from "./app.ts";
import { sameOrigin, sessionMiddleware } from "./auth/session.ts";
import { getAdsb, getProvider, getTrace } from "./deps.ts";
import type { Env } from "./env.ts";
import { runDaily } from "./jobs/daily.ts";
import { warnIfAdsbKeyMissing } from "./lib/adsb-key.ts";
import { Db } from "./lib/db.ts";
import { logError } from "./lib/errors.ts";
import { tick } from "./poll/tick.ts";
import { admin } from "./routes/admin.ts";
import { flights } from "./routes/flights.ts";
import { friendFlights } from "./routes/friend-flights.ts";
import { friends } from "./routes/friends.ts";
import { imports } from "./routes/imports.ts";
import { invites } from "./routes/invites.ts";
import { live } from "./routes/live.ts";
import { meRoutes } from "./routes/me.ts";
import { shareLinks } from "./routes/share-links.ts";
import { sharePage } from "./routes/share-page.ts";
import { sync } from "./routes/sync.ts";
import { webauthn } from "./routes/webauthn.ts";

const app = newApp();

app.use("/api/*", async (c, next) => {
  c.set("db", new Db(c.env.DB));
  await next();
});
app.use("/api/*", sameOrigin);
app.use("/api/*", sessionMiddleware);
app.use("/api/*", async (c, next) => {
  await next();
  // Private API: never cached by shared caches, never indexed.
  c.header("Cache-Control", "private, no-store");
  c.header("X-Robots-Tag", "noindex");
});

app.get("/api/health", async (c) => {
  const row = await c.var.db.first<{ ok: number }>("SELECT 1 AS ok");
  return c.json({ ok: row?.ok === 1, environment: c.env.ENVIRONMENT });
});

app.route("/api", invites);
app.route("/api", webauthn);
app.route("/api", admin);
app.route("/api", meRoutes);
app.route("/api", imports);
app.route("/api", flights);
app.route("/api", shareLinks);
app.route("/api", friends);
app.route("/api", friendFlights);
app.route("/api", live);
// The public share page: no session, no cookies, no /api middleware.
app.route("/s", sharePage);
app.route("/api", sync);

app.notFound((c) => c.json({ error: "not_found" }, 404));
app.onError(async (err, c) => {
  await logError(new Db(c.env.DB), `http ${c.req.method} ${new URL(c.req.url).pathname}`, err);
  return c.json({ error: "server_error" }, 500);
});

/** 03:17 UTC: the daily job's minute. */
function isPurgeMinute(ms: number): boolean {
  const d = new Date(ms);
  return d.getUTCHours() === 3 && d.getUTCMinutes() === 17;
}

export default {
  fetch: app.fetch,
  /**
   * The 1-minute cron. Idle ticks cost one subrequest. Once a day (03:17 UTC) the
   * minute goes to the retention purge instead of the tick: both would share one invocation's
   * subrequests (D1 calls and fetches together, 50 on Free:
   * https://developers.cloudflare.com/workers/platform/limits/, read 2026-11-08; the Db's meter
   * keeps each invocation at 45, lib/meter.ts), and a busy tick would leave purge rules waiting. Skipping that one tick is harmless: a missed poll stage is
   * done at the next tick (schedule.ts). Chosen over a second cron trigger, which would spend
   * Free-plan triggers (5 per account, shared by staging and production:
   * https://developers.cloudflare.com/workers/platform/limits/, read 2026-11-08) and whose
   * overlap with the every-minute trigger at 03:17 the docs don't define.
   */
  async scheduled(controller: ScheduledController, env: Env, _ctx: ExecutionContext) {
    const now = Math.floor(controller.scheduledTime / 1000);
    const db = new Db(env.DB);
    warnIfAdsbKeyMissing(env);
    if (isPurgeMinute(controller.scheduledTime)) {
      await runDaily(db, now);
      return;
    }
    const started = Date.now();
    try {
      const adsb = getAdsb();
      const trace = getTrace();
      const report = await tick(env, db, {
        now,
        provider: getProvider(env),
        ...(adsb ? { adsb } : {}),
        ...(trace ? { trace } : {}),
      });
      // Workers Logs: one line per busy tick (CPU per invocation is in Workers Metrics; move to the
      // $5 plan at the first `exceededCpu` outcome there).
      if (report.due) console.log(JSON.stringify({ tick: report, wallMs: Date.now() - started }));
    } catch (err) {
      await logError(db, "cron.tick", err);
    }
  },
} satisfies ExportedHandler<Env>;
