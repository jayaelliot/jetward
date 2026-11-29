/** Route table for the tiny pushState router (pure, so it can be tested). */

/** The pages under Settings, one per topic (`/settings/<section>`). */
export const SETTINGS_SECTIONS = [
  "notifications",
  "display",
  "map",
  "units",
  "passports",
  "friends",
  "share-links",
  "devices",
  "passkeys",
  "account",
  "data",
] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

const isSettingsSection = (s: string): s is SettingsSection =>
  (SETTINGS_SECTIONS as readonly string[]).includes(s);

export type Route =
  | { name: "flights" }
  /** `friendId` set: a friend's flight, read-only (`/f/<id>/from/<friendId>`). */
  | { name: "flight"; id: string; friendId?: string }
  | { name: "invite"; token: string }
  | { name: "alerts" }
  | { name: "admin" }
  | { name: "data-sources" }
  | { name: "settings" }
  | { name: "settings-section"; section: SettingsSection }
  /** One friend's page under Settings › Friends. */
  | { name: "settings-friend"; id: string }
  | { name: "passport" }
  | { name: "passport-map" }
  | { name: "where" }
  /** The full-screen Where-can-I-go map on the shared stage. */
  | { name: "where-map" }
  /** An old path that now lives elsewhere: replace the URL with `to` (/map → /). */
  | { name: "redirect"; to: string }
  | { name: "not-found" };

export function normalizePath(path: string): string {
  const clean = path.split("?")[0]?.split("#")[0] ?? "/";
  return clean.replace(/\/+$/, "") || "/";
}

function decode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

export function matchRoute(rawPath: string): Route {
  const path = normalizePath(rawPath);
  switch (path) {
    case "/":
      return { name: "flights" };
    case "/alerts":
      return { name: "alerts" };
    case "/admin":
      return { name: "admin" };
    case "/data-sources":
      return { name: "data-sources" };
    case "/settings":
      return { name: "settings" };
    case "/map":
      return { name: "redirect", to: "/" };
    case "/passport":
      return { name: "passport" };
    case "/passport/map":
      return { name: "passport-map" };
    case "/passport/where":
      return { name: "where" };
    case "/passport/where/map":
      return { name: "where-map" };
  }
  const flight = /^\/f\/([^/]+)$/.exec(path);
  if (flight?.[1]) return { name: "flight", id: decode(flight[1]) };
  const friendFlight = /^\/f\/([^/]+)\/from\/([^/]+)$/.exec(path);
  if (friendFlight?.[1] && friendFlight[2]) {
    return { name: "flight", id: decode(friendFlight[1]), friendId: decode(friendFlight[2]) };
  }
  const friend = /^\/settings\/friends\/([^/]+)$/.exec(path);
  if (friend?.[1]) return { name: "settings-friend", id: decode(friend[1]) };
  const settings = /^\/settings\/([^/]+)$/.exec(path);
  if (settings?.[1]) {
    const section = decode(settings[1]);
    // An unknown topic (an old link) lands on the Settings list rather than "not found".
    return isSettingsSection(section)
      ? { name: "settings-section", section }
      : { name: "redirect", to: "/settings" };
  }
  const invite = /^\/invite\/([^/]+)$/.exec(path);
  if (invite?.[1]) return { name: "invite", token: decode(invite[1]) };
  return { name: "not-found" };
}

/** Which bottom-bar tab a route belongs to (flight pages count as Flights). */
export function tabFor(route: Route): "/" | "/passport" | "/settings" | null {
  switch (route.name) {
    case "flights":
    case "flight":
    case "alerts":
      return "/";
    case "passport":
    case "passport-map":
    case "where":
    case "where-map":
      return "/passport";
    case "settings":
    case "settings-section":
    case "settings-friend":
    case "data-sources":
    case "admin":
      return "/settings";
    default:
      return null;
  }
}
