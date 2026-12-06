import { env, exports } from "cloudflare:workers";
import { Db } from "../src/lib/db.ts";
import { createInvite } from "../src/routes/invites.ts";
import { softAuthenticator } from "./soft-authenticator.ts";

export const ORIGIN = "http://localhost:5173";
export const db = () => new Db(env.DB);

/** A browser: keeps its session cookie between calls. */
export class Client {
  cookie = "";
  async call(path: string, body?: unknown, method?: string): Promise<Response> {
    const headers: Record<string, string> = { Origin: ORIGIN };
    if (this.cookie) headers.Cookie = this.cookie;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const res = await exports.default.fetch(
      new Request(`${ORIGIN}${path}`, {
        method: method ?? (body === undefined ? "GET" : "POST"),
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    );
    const set = res.headers.get("Set-Cookie");
    if (set) {
      const m = /lf_session=([^;]*)/.exec(set);
      if (m) this.cookie = m[1] ? `lf_session=${m[1]}` : "";
    }
    return res;
  }
  async json<T = Record<string, unknown>>(path: string, body?: unknown, method?: string) {
    const res = await this.call(path, body, method);
    return { status: res.status, body: (await res.json()) as T };
  }
}

/** The test email for a first name: "Ada" gets ada@example.com. */
export const emailFor = (firstName: string) => `${firstName.toLowerCase()}@example.com`;

/**
 * Claims an invite link with a fresh software passkey. Returns the signed-in client. A new
 * account (a first name given) also gets an email: `email`, or emailFor(firstName).
 */
export async function claim(inviteUrl: string, firstName?: string, email?: string) {
  const token = inviteUrl.split("/invite/")[1] ?? "";
  const client = new Client();
  const passkey = await softAuthenticator(new URL(ORIGIN).hostname, ORIGIN);
  const account = firstName ? { firstName, email: email ?? emailFor(firstName) } : {};
  const opt = await client.json<{ challengeId: string; options: never }>(
    "/api/auth/register/options",
    { inviteToken: token, ...account },
  );
  if (opt.status !== 200) return { client, passkey, res: opt };
  const res = await client.json("/api/auth/register/verify", {
    challengeId: opt.body.challengeId,
    response: await passkey.create(opt.body.options),
    ...account,
  });
  return { client, passkey, res };
}

export async function resetDb() {
  const tables = [
    "sync_change",
    "flight_event",
    "flight_track",
    "user_flight",
    "share_link",
    "friend_flight_alert",
    "friend",
    "flight",
    "device",
    "session",
    "credential",
    "invite",
    "import_batch",
    "auth_challenge",
    "rate_limit",
    "usage_counter",
    "poll_log",
    "app_state",
    "provider_raw",
    "error_log",
    "user_passport",
    "user",
  ];
  await env.DB.batch(tables.map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
}

/** Owner account, signed in. */
export async function owner() {
  const inv = await createInvite(db(), ORIGIN, { kind: "owner", createdBy: null });
  return claim(inv.url, "Dee");
}
