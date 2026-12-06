import { api } from "./api.ts";

/**
 * Push subscription. `renewSubscription` runs on every app open: it re-sends the
 * current subscription (the server clears failure flags) or makes one if permission exists but
 * the subscription was dropped (iOS does that). `pushStatus` feeds the "alerts may be off" warning.
 */
export type PushStatus = "unsupported" | "needs_install" | "default" | "denied" | "on" | "off";

const b64uToBytes = (s: string) => {
  const b = atob(
    s.replaceAll("-", "+").replaceAll("_", "/") + "=".repeat((4 - (s.length % 4)) % 4),
  );
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
};

function supported() {
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

export async function pushStatus(): Promise<PushStatus> {
  if (!supported()) {
    // iOS only offers push to Home Screen apps.
    return /iPhone|iPad/.test(navigator.userAgent) ? "needs_install" : "unsupported";
  }
  if (Notification.permission === "denied") return "denied";
  if (Notification.permission === "default") return "default";
  const reg = await navigator.serviceWorker.ready;
  return (await reg.pushManager.getSubscription()) ? "on" : "off";
}

async function send(sub: PushSubscription, label?: string) {
  const j = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
  await api("/api/devices", {
    body: { endpoint: j.endpoint, keys: j.keys, ...(label ? { label } : {}) },
  });
}

async function subscribe(): Promise<PushSubscription> {
  const { vapidPublicKey } = await api<{ vapidPublicKey: string }>("/api/config");
  const reg = await navigator.serviceWorker.ready;
  return reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: b64uToBytes(vapidPublicKey),
  });
}

/** Asks for permission (call from a tap, after the soft explanation screen) and subscribes. */
export async function enablePush(label?: string): Promise<PushStatus> {
  if (!supported()) return pushStatus();
  const perm = await Notification.requestPermission();
  if (perm !== "granted") return pushStatus();
  await send(await subscribe(), label);
  return "on";
}

/** On every app open. Never prompts. */
export async function renewSubscription(): Promise<PushStatus> {
  const st = await pushStatus();
  if (st !== "on" && st !== "off") return st;
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription()) ?? (await subscribe());
    await send(sub);
    return "on";
  } catch {
    return "off";
  }
}
