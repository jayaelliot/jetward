import { createObservable, useObservableValue } from "./observable.ts";
import { normalizePath } from "./routes.ts";

/** Minimal pushState router: one current path, `navigate()` and a hook. No dependency. */
const changes = createObservable();
let current = typeof location === "undefined" ? "/" : normalizePath(location.pathname);

function set(path: string) {
  const next = normalizePath(path);
  if (next === current) return;
  current = next;
  changes.emit();
}

/*
 * No history stack (owner, 2026-11-11): Back and forward happen only through the app's own
 * buttons, never a swipe from the screen edge. iOS turns that swipe into history back, and a page
 * cannot cancel it, so the app never pushes an entry: every navigation replaces the current one
 * and there is nothing behind it to swipe to.
 */

export function navigate(to: string) {
  history.replaceState(null, "", to);
  set(to);
  scrollTo(0, 0);
}

export function usePath(): string {
  return useObservableValue(changes, () => current);
}

let installed = false;
/** Intercepts clicks on same-origin links and back/forward; call once. */
export function installRouter() {
  if (installed) return;
  installed = true;
  addEventListener("popstate", () => set(location.pathname));
  document.addEventListener("click", (event) => {
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const anchor = (event.target as Element).closest("a");
    if (
      !anchor ||
      (anchor.target && anchor.target !== "_self") ||
      anchor.hasAttribute("download")
    ) {
      return;
    }
    const href = anchor.getAttribute("href");
    if (!href?.startsWith("/") || href.startsWith("//")) return;
    event.preventDefault();
    navigate(href);
  });
  // A tap on a notification while the app is open asks us to go to the flight (sw.ts).
  navigator.serviceWorker?.addEventListener("message", (event) => {
    const d = event.data as { type?: string; url?: string } | null;
    if (d?.type === "navigate" && typeof d.url === "string" && d.url.startsWith("/"))
      navigate(d.url);
  });
}
