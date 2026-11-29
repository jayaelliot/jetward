// Error text moved to errors.ts (SHELL-30); re-exported so existing importers need no edit.
export { emailErrorText, passkeyError } from "./errors.ts";

export type Platform = "ios" | "mac" | "other";

export type UserAgentLabel = "settings" | "device";

/** The two existing Settings label sets share matching precedence but differ in their copy. */
export function userAgentLabel(ua: string, label: UserAgentLabel = "settings"): string {
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad/.test(ua)) return "iPad";
  if (/Macintosh/.test(ua)) return "Mac";
  if (/Android/.test(ua)) return label === "device" ? "Android device" : "Android";
  if (/Windows/.test(ua)) return label === "device" ? "Windows PC" : "Windows";
  return label === "device" ? "Device" : "This device";
}

/** Invite's existing passkey copy, including iPadOS's touch-enabled Macintosh UA handling. */
export function invitePasskeyLabel(ua: string, maxTouchPoints: number): string {
  if (/iPhone|iPad|iPod/.test(ua)) return "iPhone or iPad";
  if (/Macintosh/.test(ua)) return maxTouchPoints > 1 ? "iPhone or iPad" : "Mac";
  return "This device";
}

/** True inside the Home Screen / Dock app (where passkeys should be made, ADR 0006). */
export function isInstalled(): boolean {
  return (
    matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

/** iPhone/iPad (iPadOS says "Macintosh" but has touch), Mac, or anything else. */
export function platform(): Platform {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua)) return "ios";
  if (/Macintosh/.test(ua)) return navigator.maxTouchPoints > 1 ? "ios" : "mac";
  return "other";
}

/**
 * Safari's Page Zoom as a percentage, from the screen's short side (points, unaffected by zoom)
 * and the window width (CSS px), or null when it can't be read: only in portrait, where the two
 * measure the same axis. At 85 % a 393 pt iPhone reports a 462 px window.
 */
export function zoomPercent(
  screenShort: number,
  winWidth: number,
  winHeight: number,
): number | null {
  if (!(screenShort > 0 && winWidth > 0) || winHeight <= winWidth) return null;
  return Math.round((screenShort / winWidth) * 100);
}

/** The page zoom on an iPhone or iPad when it isn't 100 % (±2 for rounding), otherwise null. */
export function offPageZoom(): number | null {
  if (platform() !== "ios") return null;
  const z = zoomPercent(Math.min(screen.width, screen.height), innerWidth, innerHeight);
  return z !== null && Math.abs(z - 100) > 2 ? z : null;
}
