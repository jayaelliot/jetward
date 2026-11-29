import { b64uDecode } from "./base64url.ts";
import { encryptWebPush } from "./encrypt.ts";
import { type VapidKeys, vapidAuthorization } from "./vapid.ts";

export interface PushSubscriptionJson {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export interface SendOptions {
  subscription: PushSubscriptionJson;
  /** Message body, usually JSON text. */
  payload: string;
  vapid: VapidKeys;
  subject: string;
  /** Seconds the push service may hold the message (2 h status, 12 h landed). */
  ttl: number;
  urgency?: "very-low" | "low" | "normal" | "high";
  /** Replaces an earlier undelivered message with the same topic (base64url chars, max 32). */
  topic?: string;
  nowSeconds?: number;
  /** Precomputed Authorization header (e.g. from VapidSigner); skips signing per push. */
  authorization?: string;
}

export type SendResult =
  | { ok: true; status: number }
  | { ok: false; status: number; gone: boolean; body: string };

/** Sends one push. `gone` is true for 404/410: the subscription is dead and should be flagged. */
export async function sendPush(opts: SendOptions): Promise<SendResult> {
  const { subscription } = opts;
  const body = await encryptWebPush({
    payload: new TextEncoder().encode(opts.payload),
    uaPublic: b64uDecode(subscription.keys.p256dh),
    authSecret: b64uDecode(subscription.keys.auth),
  });
  const headers: Record<string, string> = {
    Authorization:
      opts.authorization ??
      (await vapidAuthorization({
        endpoint: subscription.endpoint,
        subject: opts.subject,
        keys: opts.vapid,
        nowSeconds: opts.nowSeconds ?? Math.floor(Date.now() / 1000),
      })),
    "Content-Encoding": "aes128gcm",
    "Content-Type": "application/octet-stream",
    TTL: String(opts.ttl),
  };
  if (opts.urgency) headers.Urgency = opts.urgency;
  if (opts.topic) headers.Topic = opts.topic;

  const res = await fetch(subscription.endpoint, {
    method: "POST",
    headers,
    body,
    signal: AbortSignal.timeout(10_000),
  });
  if (res.ok) return { ok: true, status: res.status };
  return {
    ok: false,
    status: res.status,
    gone: res.status === 404 || res.status === 410,
    body: (await res.text()).slice(0, 300),
  };
}
