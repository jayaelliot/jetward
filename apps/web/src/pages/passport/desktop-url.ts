import { parseYear } from "./map-model.ts";

export type DesktopView = "routes" | "visa";

/** `?view=routes|visa` (anything else is Routes). */
export function parseView(search: string): DesktopView {
  return new URLSearchParams(search).get("view") === "visa" ? "visa" : "routes";
}

/** The desktop Passport's one URL: `/passport?view=routes|visa[&year=Y]`. */
export function desktopPassportHref(view: DesktopView, year: number | null): string {
  return year == null ? `/passport?view=${view}` : `/passport?view=${view}&year=${year}`;
}

/** What a URL's query says: the view and the year (null for All or a malformed year). */
export function parseDesktopUrl(search: string): { view: DesktopView; year: number | null } {
  return { view: parseView(search), year: parseYear(search) };
}
