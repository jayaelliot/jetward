import { useEffect, useState } from "preact/hooks";

/** Wide layout from this width: a floating left panel, no detents. */
export const WIDE_MIN_PX = 720;
/** Desktop Passport layout threshold. */
export const DESKTOP_MIN_PX = 1100;

export const isDesktopWidth = (width: number): boolean => width >= DESKTOP_MIN_PX;

export interface Viewport {
  width: number;
  height: number;
  safeTop: number;
  safeBottom: number;
  wide: boolean;
  desktop: boolean;
}

let probe: HTMLDivElement | null = null;

/**
 * The safe-area insets and the real height of the window, through a hidden element fixed to the
 * top and bottom. On iOS 26+ Home Screen apps, innerHeight and 100dvh can stay a status-bar height
 * short while fixed layers reach the screen bottom (WebKit bugs 301108, 301994), so the fixed box
 * is the height everything is sized from.
 */
function measure(): { top: number; bottom: number; height: number } {
  if (!probe) {
    probe = document.createElement("div");
    probe.setAttribute("aria-hidden", "true");
    probe.style.cssText =
      "position:fixed;left:0;top:0;bottom:0;width:0;visibility:hidden;pointer-events:none;" +
      "padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)";
    document.body.appendChild(probe);
  }
  const cs = getComputedStyle(probe);
  return {
    top: Number.parseFloat(cs.paddingTop) || 0,
    bottom: Number.parseFloat(cs.paddingBottom) || 0,
    height: Math.round(probe.getBoundingClientRect().height) || window.innerHeight,
  };
}

function readViewport(): Viewport {
  const width = window.innerWidth;
  const m = measure();
  return {
    width,
    height: m.height,
    safeTop: m.top,
    safeBottom: m.bottom,
    wide: width >= WIDE_MIN_PX,
    desktop: isDesktopWidth(width),
  };
}

/**
 * Keeps `--app-h` on the root at the real window height (see `measure`); CSS uses it where it
 * would otherwise use 100dvh. Re-read whenever iOS may have resized the window, and once more
 * shortly after start, when a Home Screen app sometimes settles late.
 */
export function installAppHeight(): void {
  const root = document.documentElement;
  const update = () => root.style.setProperty("--app-h", `${measure().height}px`);
  update();
  setTimeout(update, 500);
  for (const type of ["resize", "orientationchange", "pageshow"]) addEventListener(type, update);
  visualViewport?.addEventListener("resize", update);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) update();
  });
}

/** The window's size and safe areas, updated on resize and rotation. */
export function useViewport(): Viewport {
  const [v, setV] = useState(readViewport);
  useEffect(() => {
    let raf = 0;
    const update = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const next = readViewport();
        setV((prev) =>
          prev.width === next.width &&
          prev.height === next.height &&
          prev.safeTop === next.safeTop &&
          prev.safeBottom === next.safeBottom &&
          prev.desktop === next.desktop
            ? prev
            : next,
        );
      });
    };
    addEventListener("resize", update);
    addEventListener("orientationchange", update);
    return () => {
      cancelAnimationFrame(raf);
      removeEventListener("resize", update);
      removeEventListener("orientationchange", update);
    };
  }, []);
  return v;
}

/** Panel width in the wide layout: clamp(360px, 34vw, 420px). */
export function panelWidth(width: number): number {
  return Math.min(420, Math.max(360, Math.round(width * 0.34)));
}
