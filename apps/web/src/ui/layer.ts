import { useEffect, useState } from "preact/hooks";
import { WIDE_MIN_PX } from "../shell/viewport.ts";

/*
 * Shared plumbing for modal layers (ModalSheet, ConfirmDialog): a body-level portal host, making
 * everything else inert while a layer is up, and keeping Tab inside it.
 */

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const mediaQuery = (query: string): MediaQueryList | null =>
  typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia(query)
    : null;
export const reducedTransparency = mediaQuery("(prefers-reduced-transparency: reduce)");
export const moreContrast = mediaQuery("(prefers-contrast: more)");
export const NOOP = () => {};
export const glassAllowed = () => !reducedTransparency?.matches && !moreContrast?.matches;

/**
 * A div appended to <body> while `active`, for createPortal. Portalling keeps fixed
 * positioning out of transformed ancestors (the home sheet moves by translateY).
 */
export function useLayerHost(active: boolean): HTMLDivElement | null {
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!active) return;
    const el = document.createElement("div");
    el.className = "ui-layer";
    document.body.appendChild(el);
    setHost(el);
    return () => {
      el.remove();
      setHost(null);
    };
  }, [active]);
  return host;
}

/**
 * Make every other child of <body> inert (and hidden from assistive tech) until the returned
 * function runs. Nested layers stack: each restores only what it changed.
 */
export function isolate(layer: HTMLElement): () => void {
  const changed: HTMLElement[] = [];
  for (const el of Array.from(document.body.children)) {
    if (!(el instanceof HTMLElement) || el === layer || el.inert) continue;
    if (el.tagName === "SCRIPT" || el.hasAttribute("data-keep-live")) continue;
    el.inert = true;
    changed.push(el);
  }
  return () => {
    for (const el of changed) el.inert = false;
  };
}

/** Keep Tab and Shift-Tab cycling inside `container`. Call from a keydown handler. */
export function trapTab(event: KeyboardEvent, container: HTMLElement) {
  if (event.key !== "Tab") return;
  const items = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => el.getClientRects().length > 0 && !el.closest("[inert]"),
  );
  const first = items[0];
  const last = items[items.length - 1];
  if (!first || !last) {
    event.preventDefault();
    container.focus();
    return;
  }
  const active = document.activeElement;
  if (event.shiftKey && (active === first || active === container)) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && active === last) {
    event.preventDefault();
    first.focus();
  }
}

export function prefersReducedMotion(): boolean {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

/** Wide layout: from 720 px, modals are centred dialogs without drag. */
export function isWideLayout(): boolean {
  return window.matchMedia?.(`(min-width: ${WIDE_MIN_PX}px)`).matches ?? false;
}
