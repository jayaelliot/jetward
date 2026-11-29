import { readSettings, type UserSettings } from "@jetward/core";
import { ApiError, api } from "../data/api.ts";
import { getMe, type Me } from "../data/auth.ts";
import { getMeta, setMeta } from "../data/db.ts";
import { adoptPassports, passportsWriteEpoch, resetPassports } from "../data/passports.ts";
import { runSignOutResets } from "../data/sign-out.ts";
import { setState } from "../data/store.ts";
import { bindUser, syncNow } from "../data/sync.ts";
import { createObservable, useObservableValue } from "./observable.ts";

/**
 * The signed-in user's profile and settings. The data layer has no store for these, so
 * this small module keeps `Me` in memory and in IndexedDB (settings and theme work offline).
 */
let me: Me | null = null;
const changes = createObservable();
const emit = () => changes.emit();

export const getCachedMe = () => me;

/** Bumped when a settings save starts and ends: a `/me` answer that began earlier may be stale. */
let settingsEpoch = 0;

function setMe(next: Me | null) {
  me = next;
  applyTheme(readSettings(next?.settings).theme);
  emit();
}

export function useMe(): Me | null {
  return useObservableValue(changes, () => me);
}

export const settingsOf = (m: Me | null): UserSettings => readSettings(m?.settings);

export function useSettings(): UserSettings {
  return settingsOf(useMe());
}

/** Theme from the setting; "system" follows the device. Remembered for the next first paint. */
function applyTheme(theme: UserSettings["theme"]) {
  const root = document.documentElement;
  if (theme === "system") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", theme);
  try {
    localStorage.setItem("lf-theme", theme);
  } catch {
    // private mode: fine
  }
  // Matches --canvas. "system" restores each media query's own colour.
  for (const m of document.querySelectorAll('meta[name="theme-color"]')) {
    const own = m.getAttribute("media")?.includes("dark") ? THEME_DARK : THEME_LIGHT;
    m.setAttribute(
      "content",
      theme === "dark" ? THEME_DARK : theme === "light" ? THEME_LIGHT : own,
    );
  }
}

const THEME_LIGHT = "#f2f2f7";
const THEME_DARK = "#000000";

export function applyStoredTheme() {
  try {
    const t = localStorage.getItem("lf-theme");
    if (t === "light" || t === "dark") applyTheme(t);
  } catch {
    // ignore
  }
}

export async function loadCachedMe() {
  const cached = await getMeta<Me | null>("me", null);
  if (cached && !me) setMe(cached);
}

/** Startup: cached profile first, then the network; an unreadable cache must not stop the refresh. */
export async function bootMe() {
  await loadCachedMe().catch(() => {
    // IndexedDB unavailable or failed: carry on with the network.
  });
  await refreshMe();
}

function detectTz(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

/** Fetches the profile. 401 → signed out; offline → keep what we have. Saves homeTz once. */
export async function refreshMe(): Promise<Me | null> {
  try {
    const settingsAtStart = settingsEpoch;
    const passportsAtStart = passportsWriteEpoch();
    const answer = await getMe();
    // Another account than the one the store belongs to: wipe it first, then pull this one's.
    if (await bindUser(answer.id)) void syncNow();
    // A save that began or ended while this was in flight is newer than the answer: keep it.
    const fresh =
      settingsEpoch !== settingsAtStart && me ? { ...answer, settings: me.settings } : answer;
    setMe(fresh);
    if (Array.isArray(fresh.passports) && passportsWriteEpoch() === passportsAtStart) {
      adoptPassports(fresh.passports);
    }
    await setMeta("me", fresh);
    setState({ auth: "signed_in" });
    const tz = detectTz();
    if (!fresh.homeTz && tz) void saveHomeTz(tz);
    return fresh;
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      setMe(null);
      setState({ auth: "signed_out" });
    }
    return me;
  }
}

async function saveHomeTz(tz: string) {
  try {
    await api("/api/me/settings", { method: "PATCH", body: { homeTz: tz } });
    if (me) {
      setMe({ ...me, homeTz: tz });
      await setMeta("me", me);
    }
  } catch {
    // retried at the next app open
  }
}

/** Saves a settings change: shown at once, rolled back if the server says no. */
export async function updateSettings(patch: Partial<UserSettings>): Promise<boolean> {
  if (!me) return false;
  const before = me;
  settingsEpoch++;
  setMe({ ...me, settings: { ...me.settings, ...patch } });
  try {
    const res = await api<{ settings: Record<string, unknown> }>("/api/me/settings", {
      method: "PATCH",
      body: patch,
    });
    if (me) {
      setMe({ ...me, settings: res.settings });
      await setMeta("me", me);
    }
    return true;
  } catch {
    setMe(before);
    return false;
  } finally {
    settingsEpoch++;
  }
}

/** Sets or changes my email. Throws ApiError (email_invalid, email_taken, offline...). */
export async function saveEmail(email: string): Promise<string> {
  const res = await api<{ email: string }>("/api/me/email", { method: "PUT", body: { email } });
  if (me) {
    setMe({ ...me, email: res.email });
    await setMeta("me", me);
  }
  return res.email;
}

export function clearMe() {
  me = null;
  resetPassports();
  runSignOutResets();
  emit();
}

export interface TimeCtxValue {
  mode: UserSettings["timeMode"];
  homeTz: string | null;
}

/** Time-mode context for rendering clock times. */
export function useTimeCtx(): TimeCtxValue {
  const m = useMe();
  const s = settingsOf(m);
  return { mode: s.timeMode, homeTz: m?.homeTz ?? null };
}
