import {
  ALERT_GROUP,
  type AlertMessage,
  type Change,
  CONFIG,
  type FriendAlertLevel,
  formatAlert,
  friendLevelAllows,
  higherLevel,
  inQuietHours,
  pushPayload,
  QUIET_EXEMPT,
  readSettings,
} from "@jetward/core";
import { sendPush, VapidSigner } from "@jetward/push";
import type { Env } from "../env.ts";
import { type FlightRow, labelOf, longLabelOf } from "../flights/service.ts";
import type { Db } from "../lib/db.ts";
import { errorStmt } from "../lib/errors.ts";
import { DAY, parseJson } from "../lib/util.ts";
import { homeZoneOf } from "./home-zone.ts";
import { type Recipient, recipients } from "./recipients.ts";
import { newStampLine } from "./stamp.ts";

/**
 * Alert fan-out. One push per recipient per poll with all of
 * that recipient's changes; cancel/divert ignore the daily cap; every alert is written to the
 * recipient's alert log (flight_event with user_id) whatever happens to the push.
 */

let signer: { key: string; s: VapidSigner } | null = null;
function vapidSigner(env: Env): VapidSigner | null {
  if (!env.VAPID_PRIVATE_KEY || !env.VAPID_PUBLIC_KEY.startsWith("B")) return null;
  const key = env.VAPID_PUBLIC_KEY;
  if (!signer || signer.key !== key) {
    signer = {
      key,
      s: new VapidSigner(
        { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY },
        env.APP_ORIGIN,
      ),
    };
  }
  return signer.s;
}

interface DeviceRow {
  id: string;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

const DEVICE_COLS = "d.id, d.user_id, d.endpoint, d.p256dh, d.auth";
/** Devices that can still receive: unmuted and not flagged gone (410/404). */
const LIVE_DEVICE = "d.muted = 0 AND d.last_410_at IS NULL";

export type PushOutcome = "sent" | "partial" | "failed" | "no_device" | "no_key" | "skipped";

interface PushMsg {
  title: string;
  body: string;
  url: string;
  tag: string;
  ttl: number;
  urgent: boolean;
}

/**
 * Sends one message to the given devices of one user, one fetch each while the invocation's
 * meter (lib/meter.ts) has room; devices past that are skipped. The device rows' updates (and any
 * send error) are added to `writes` for the caller's batch. Flags dead endpoints (410/404): a
 * flagged row is kept (Settings and /admin show it), skipped from then on, and comes back when the
 * app re-subscribes (POST /api/me/devices clears last_410_at).
 */
async function sendTo(
  env: Env,
  db: Db,
  s: VapidSigner,
  devices: DeviceRow[],
  msg: PushMsg,
  now: number,
  writes: D1PreparedStatement[],
): Promise<{ outcome: PushOutcome; gone: boolean }> {
  if (devices.length === 0) return { outcome: "no_device", gone: false };
  let ok = 0;
  let tried = 0;
  let gone = false;
  const payload = pushPayload(msg);
  for (const d of devices) {
    if (!db.meter.fits(1)) break;
    db.meter.spend(1); // the push service fetch
    tried++;
    try {
      const res = await sendPush({
        subscription: { endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } },
        payload,
        vapid: { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY ?? "" },
        subject: env.APP_ORIGIN,
        ttl: msg.ttl,
        urgency: msg.urgent ? "high" : "normal",
        // Topic replaces an undelivered older push of the same flight (base64url, ≤ 32 chars).
        topic: msg.tag.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32),
        authorization: await s.authorization(d.endpoint, now),
      });
      if (res.ok) {
        ok++;
        writes.push(
          db.stmt(
            "UPDATE device SET last_ok_at = ?, fail_count = 0, last_error = NULL WHERE id = ?",
            now,
            d.id,
          ),
        );
      } else {
        writes.push(
          db.stmt(
            `UPDATE device SET fail_count = fail_count + 1, last_error = ?,
               last_410_at = CASE WHEN ? THEN ? ELSE last_410_at END WHERE id = ?`,
            `${res.status} ${res.body}`.slice(0, 200),
            res.gone ? 1 : 0,
            now,
            d.id,
          ),
        );
        if (res.gone) gone = true;
      }
    } catch (err) {
      writes.push(errorStmt(db, "push.send", err, { device: d.id }));
    }
  }
  if (tried === 0) return { outcome: "skipped", gone };
  return { outcome: ok === devices.length ? "sent" : ok > 0 ? "partial" : "failed", gone };
}

/**
 * Sends one message to every unmuted device of a user: the device query, a fetch per device and
 * one write batch. "skipped" when the invocation's meter has no room for even one push.
 */
export async function pushToUser(
  env: Env,
  db: Db,
  userId: string,
  msg: PushMsg,
  now: number,
): Promise<PushOutcome> {
  const s = vapidSigner(env);
  if (!s) return "no_key";
  if (!db.meter.fits(3)) return "skipped"; // device query + one push + the write batch
  db.meter.hold(1); // the write batch
  const devices = await db.all<DeviceRow & { first_name: string }>(
    `SELECT ${DEVICE_COLS}, u.first_name FROM device d JOIN user u ON u.id = d.user_id
     WHERE d.user_id = ? AND ${LIVE_DEVICE} ORDER BY d.created_at`,
    userId,
  );
  const writes: D1PreparedStatement[] = [];
  const r = await sendTo(env, db, s, devices, msg, now, writes);
  db.meter.release(1);
  if (writes.length) await db.batch(writes);
  if (r.gone) await notifyOwnerPushFailure(env, db, userId, devices[0]?.first_name, now);
  return r.outcome;
}

/**
 * Owner-only notices (budget at 80 %, a device's push endpoint died). Written to the
 * owner's alert log under the pseudo flight id "admin" and pushed to the owner's devices.
 * Costs 2 D1 calls (owner lookup, alert-log row) that callers must have room for; the push itself
 * only goes out if the meter has room left.
 */
export async function ownerNotice(
  env: Env,
  db: Db,
  text: string,
  now: number,
  skipUserId?: string,
) {
  const owner = await db.first<{ id: string }>("SELECT id FROM user WHERE role = 'owner'");
  if (!owner) return;
  db.meter.hold(1); // the alert-log row
  const status =
    owner.id === skipUserId
      ? "skipped"
      : await pushToUser(
          env,
          db,
          owner.id,
          {
            title: "Jetward",
            body: text,
            url: `${env.APP_ORIGIN}/admin`,
            tag: "admin",
            ttl: 12 * 3600,
            urgent: false,
          },
          now,
        );
  db.meter.release(1);
  await db.run(
    "INSERT INTO flight_event (flight_id, flight_label, user_id, kind, summary, pushed_at, push_status, created_at) VALUES ('admin', 'Admin', ?, 'admin', ?, ?, ?, ?)",
    owner.id,
    text,
    status === "sent" ? now : null,
    status,
    now,
  );
}

/**
 * Best effort: without room for the notice it is dropped (the dead device is flagged and shows on
 * /admin anyway). The owner's own dead device can't be told by push; it still shows on /admin.
 */
async function notifyOwnerPushFailure(
  env: Env,
  db: Db,
  userId: string,
  firstName: string | undefined,
  now: number,
) {
  if (!db.meter.fits(2)) return;
  await ownerNotice(
    env,
    db,
    `Push stopped working on a device of ${firstName ?? "a user"}`,
    now,
    userId,
  );
}

/** One alert-log row of one receiver, and what happens to its push. */
interface Entry {
  userId: string;
  firstName: string;
  msg: AlertMessage;
  /** `quiet`: dropped by the receiver's quiet hours, logged, never pushed. */
  mode: "push" | "capped" | "quiet";
  /** Friend alerts: the friend the push opens (the first by name) and the names in the prefix. */
  friend: { id: string; name: string } | null;
}

/** "Ada", "Ada & Bob", "Ada, Bob & Cy". */
function joinNames(names: string[]): string {
  return names.length < 2
    ? (names[0] ?? "")
    : `${names.slice(0, -1).join(", ")} & ${names[names.length - 1]}`;
}

/**
 * Writes the shared change log and each recipient's alert log, and sends the pushes: one query
 * for the recipients (with their daily push counts), one for their devices, a fetch per device and
 * one write batch. All or nothing when `mayDefer`: if the pushes don't fit the invocation's meter,
 * nothing is sent or written and "deferred" is returned, so the caller keeps the old notified
 * state and the same changes go out on the next tick (no one gets half of them twice). Without
 * `mayDefer` (the tick's first flight, which gets the most room any tick can give it), devices
 * past the meter are skipped.
 *
 * Recipients are the flight's own travellers and followers, by their own alert switches, and the
 * traveller's friends: by the receiver's level for that friend, never by the
 * receiver's own switches (those are about their own flights). A friend who also follows or
 * travels the flight is not a friend recipient (their own link wins). Two friends of one receiver
 * on a flight make one alert, "Ada & Bob", at the higher level. The text is the flight's public
 * alert text with first names in front, never anything from the traveller's own booking.
 */
export async function dispatchChanges(
  env: Env,
  db: Db,
  flight: FlightRow,
  changes: Change[],
  now: number,
  opts: { mayDefer: boolean },
): Promise<"done" | "deferred"> {
  if (changes.length === 0) return "done";
  if (!db.meter.fits(3)) return "deferred"; // recipients, devices, the write batch
  const label = labelOf(flight);
  const longLabel = longLabelOf(flight);
  const all = formatAlert(label, changes);

  const entries: Entry[] = [];
  const friendRows = new Map<string, Recipient[]>();
  for (const r of await recipients(db, flight.id, now - DAY)) {
    if (r.role === "friend") {
      friendRows.set(r.user_id, [...(friendRows.get(r.user_id) ?? []), r]);
      continue;
    }
    const settings = readSettings(parseJson(r.settings_json, {}));
    const mine = changes.filter((c) => settings.alertGroups[ALERT_GROUP[c.kind]]);
    if (mine.length === 0) continue;
    const msg = formatAlert(label, mine);
    // A traveller's landing that earned a Passport stamp says so.
    if (r.role === "traveller" && msg.kinds.includes("landed")) {
      db.meter.hold(2); // the device query and the write batch come first
      const line = await newStampLine(env, db, r.user_id, flight, settings.homeAirport, now);
      db.meter.release(2);
      if (line) msg.body = `${msg.body} · ${line}`;
    }
    const capped = !msg.urgent && r.pushed >= CONFIG.alerts.maxPushesPerFlightPerDay;
    entries.push({
      userId: r.user_id,
      firstName: r.first_name,
      msg,
      mode: capped ? "capped" : "push",
      friend: null,
    });
  }

  for (const [userId, rows] of friendRows) {
    const first = rows[0] as Recipient;
    const level = rows.reduce<FriendAlertLevel>(
      (hi, r) => higherLevel(hi, r.level ?? "none"),
      "none",
    );
    const kept = changes.filter((c) => friendLevelAllows(level, c.kind));
    if (kept.length === 0) continue;
    const settings = readSettings(parseJson(first.settings_json, {}));
    // Quiet hours: in the receiver's home zone, everything but the flight's outcome is
    // dropped (not deferred) and logged as such.
    let send = kept;
    let dropped: Change[] = [];
    const q = settings.quietHours;
    if (q.on && kept.some((c) => !QUIET_EXEMPT.has(c.kind))) {
      let zone: string | null = null;
      if (db.meter.fits(2)) {
        db.meter.hold(2); // the device query and the write batch come first
        zone = await homeZoneOf(env, db, userId, settings.homeAirport, now);
        db.meter.release(2);
      } else if (opts.mayDefer) {
        return "deferred";
      }
      if (inQuietHours(q, zone, now)) {
        send = kept.filter((c) => QUIET_EXEMPT.has(c.kind));
        dropped = kept.filter((c) => !QUIET_EXEMPT.has(c.kind));
      }
    }
    // Whose flight it is: the friends whose level lets at least one of these changes through.
    const whose = (cs: Change[]) =>
      rows
        .filter((r) => cs.some((c) => friendLevelAllows(r.level ?? "none", c.kind)))
        .sort(
          (a, b) =>
            (a.friend_name ?? "").localeCompare(b.friend_name ?? "") ||
            (a.friend_id ?? "").localeCompare(b.friend_id ?? ""),
        );
    const add = (cs: Change[], mode: Entry["mode"]) => {
      const who = whose(cs);
      const names = joinNames(who.map((r) => r.friend_name ?? ""));
      const msg = formatAlert(label, cs, names);
      const capped = !msg.urgent && first.pushed >= CONFIG.alerts.maxPushesPerFlightPerDay;
      entries.push({
        userId,
        firstName: first.first_name,
        msg,
        mode: mode === "push" && capped ? "capped" : mode,
        friend: { id: who[0]?.friend_id ?? "", name: names },
      });
    };
    if (send.length) add(send, "push");
    if (dropped.length) add(dropped, "quiet");
  }

  const s = vapidSigner(env);
  const pushIds = [...new Set(entries.filter((e) => e.mode === "push").map((e) => e.userId))];
  const devices =
    s && pushIds.length
      ? await db.all<DeviceRow>(
          `SELECT ${DEVICE_COLS} FROM device d WHERE d.user_id IN (${pushIds.map(() => "?").join(", ")})
             AND ${LIVE_DEVICE} ORDER BY d.created_at`,
          ...pushIds,
        )
      : [];

  db.meter.hold(1); // the write batch
  if (opts.mayDefer && !db.meter.fits(devices.length)) {
    db.meter.release(1);
    return "deferred";
  }
  const writes: D1PreparedStatement[] = [
    db.stmt(
      "INSERT INTO flight_event (flight_id, flight_label, user_id, kind, summary, data_json, created_at) VALUES (?, ?, NULL, 'changes', ?, ?, ?)",
      flight.id,
      longLabel,
      all.body,
      JSON.stringify({ kinds: all.kinds }),
      now,
    ),
  ];
  const gone: Entry[] = [];
  for (const e of entries) {
    const { msg } = e;
    let status: PushOutcome | "capped" | "quiet" = e.mode === "quiet" ? "quiet" : "capped";
    if (e.mode === "push" && !s) status = "no_key";
    else if (e.mode === "push" && s) {
      const out = await sendTo(
        env,
        db,
        s,
        devices.filter((d) => d.user_id === e.userId),
        {
          title: msg.title,
          body: msg.body,
          url: e.friend
            ? `${env.APP_ORIGIN}/f/${flight.id}/from/${e.friend.id}`
            : `${env.APP_ORIGIN}/f/${flight.id}`,
          tag: `f-${flight.id}`,
          ttl: msg.ttl,
          urgent: msg.urgent,
        },
        now,
        writes,
      );
      status = out.outcome;
      if (out.gone) gone.push(e);
    }
    writes.push(
      db.stmt(
        `INSERT INTO flight_event (flight_id, flight_label, user_id, kind, summary, data_json, pushed_at, push_status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        flight.id,
        longLabel,
        e.userId,
        msg.kinds[0] ?? "changes",
        msg.body,
        JSON.stringify(
          e.friend
            ? { kinds: msg.kinds, friendId: e.friend.id, friendName: e.friend.name }
            : { kinds: msg.kinds },
        ),
        status === "sent" || status === "partial" ? now : null,
        status,
        now,
      ),
    );
  }
  db.meter.release(1);
  await db.batch(writes);
  const told = new Set<string>();
  for (const e of gone) {
    if (told.has(e.userId)) continue;
    told.add(e.userId);
    await notifyOwnerPushFailure(env, db, e.userId, e.firstName, now);
  }
  return "done";
}
