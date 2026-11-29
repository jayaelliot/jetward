/// <reference lib="webworker" />
// Service worker (ADR 0003): app-shell precaching, offline navigation fallback, and web push.
import {
  cleanupOutdatedCaches,
  createHandlerBoundToURL,
  precacheAndRoute,
} from "workbox-precaching";

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<string | { url: string; revision: string | null }>;
};

precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();

// Take over as soon as a new version is installed (registerType: "autoUpdate"). The injected
// registerSW.js never sends SKIP_WAITING, so without this a new version would wait until every
// window is closed, which an installed app rarely is. The page reloads itself (lib/sw-update.ts).
self.addEventListener("install", () => void self.skipWaiting());
self.addEventListener("message", (event) => {
  if ((event.data as { type?: string } | null)?.type === "SKIP_WAITING") void self.skipWaiting();
});
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

// Offline navigation: any page request that isn't the API or a public share page gets the app
// shell, and the client router takes it from there. /api/* is never cached.
const shell = createHandlerBoundToURL("/index.html");
self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.mode !== "navigate") return;
  const url = new URL(req.url);
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/s/")) return;
  event.respondWith(shell({ event, request: req, url }));
});

// Push (m1-api.md "Push payload"). Safari 18.4+ shows the declarative payload by itself; this
// handler shows the same notification (same tag, so it replaces rather than duplicates) elsewhere.
interface PushPayload {
  web_push?: number;
  notification?: { title?: string; body?: string; navigate?: string; tag?: string; lang?: string };
}

self.addEventListener("push", (event) => {
  let payload: PushPayload | null = null;
  try {
    payload = (event.data?.json() ?? null) as PushPayload | null;
  } catch {
    payload = null;
  }
  const n = payload?.notification;
  if (!n?.title) return;
  event.waitUntil(
    self.registration.showNotification(n.title, {
      body: n.body ?? "",
      ...(n.tag ? { tag: n.tag } : {}),
      lang: n.lang ?? "en",
      icon: "/icon-192.png",
      data: { url: n.navigate ?? "/" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const raw = (event.notification.data as { url?: string } | null)?.url ?? "/";
  // Only ever open our own origin.
  let target = new URL("/", self.location.origin);
  try {
    const u = new URL(raw, self.location.origin);
    if (u.origin === self.location.origin) target = u;
  } catch {
    // keep the default
  }
  const path = target.pathname + target.search;
  event.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const win = wins.find((w) => new URL(w.url).origin === self.location.origin);
      if (win) {
        await win.focus();
        win.postMessage({ type: "navigate", url: path });
        return;
      }
      await self.clients.openWindow(target.href);
    })(),
  );
});
