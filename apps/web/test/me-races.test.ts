import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetFakeDb } from "./fake-idb.ts";

vi.mock("../src/data/db.ts", () => import("./fake-idb.ts").then((m) => m.dbModule()));
vi.mock("@simplewebauthn/browser", () => ({
  startRegistration: async () => ({ id: "cred" }),
  startAuthentication: async () => ({ id: "cred" }),
}));

const P = await import("../src/data/passports.ts");
const { getCachedMe, refreshMe, updateSettings, clearMe } = await import("../src/lib/me.ts");
const { setState } = await import("../src/data/store.ts");

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const me = (over: Record<string, unknown>) => ({
  id: "A",
  firstName: "A",
  email: null,
  role: "member",
  homeTz: "Europe/Amsterdam",
  settings: {},
  passkeys: [],
  suggestSecondPasskey: false,
  ...over,
});

/** A promise settled from outside, to hold a response back. */
function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

beforeEach(() => {
  resetFakeDb();
  clearMe();
  setState({ online: true });
  vi.stubGlobal("document", {
    visibilityState: "hidden",
    documentElement: { removeAttribute() {}, setAttribute() {} },
    querySelectorAll: () => [],
  });
  vi.stubGlobal("localStorage", { setItem() {}, getItem: () => null });
});

afterEach(async () => {
  await new Promise((r) => setTimeout(r, 20));
  vi.unstubAllGlobals();
});

describe("a slow GET /api/me does not undo a newer write", () => {
  it("keeps the passports a PUT saved while the GET was in flight", async () => {
    const getMe = deferred<Response>();
    vi.stubGlobal("fetch", async (path: string, init: RequestInit = {}) => {
      if (path === "/api/me") return getMe.promise;
      if (path === "/api/me/passports") {
        return json({ countries: JSON.parse(String(init.body)).countries });
      }
      return json({ ok: true });
    });
    const refreshing = refreshMe();
    expect(await P.setPassports(["DE"])).toBe("ok");
    // The server built this answer before the PUT landed: it still lists nothing.
    getMe.resolve(json(me({ passports: [] })));
    await refreshing;
    expect([...P.getPassports()]).toEqual(["DE"]);
  });

  it("still adopts the passports when nothing was written meanwhile", async () => {
    vi.stubGlobal("fetch", async () => json(me({ passports: ["US"] })));
    await refreshMe();
    expect([...P.getPassports()]).toEqual(["US"]);
  });

  it("keeps a setting changed while the GET was in flight, and applies the rest", async () => {
    vi.stubGlobal("fetch", async () => json(me({ settings: { theme: "light" } })));
    await refreshMe();
    const getMe = deferred<Response>();
    vi.stubGlobal("fetch", async (path: string, init: RequestInit = {}) => {
      if (path === "/api/me") return getMe.promise;
      if (path === "/api/me/settings") {
        return json({ settings: { theme: "dark", ...JSON.parse(String(init.body)) } });
      }
      return json({ ok: true });
    });
    const refreshing = refreshMe();
    expect(await updateSettings({ theme: "dark" })).toBe(true);
    getMe.resolve(json(me({ firstName: "Renamed", settings: { theme: "light" } })));
    await refreshing;
    expect(getCachedMe()?.settings.theme).toBe("dark");
    expect(getCachedMe()?.firstName).toBe("Renamed");
  });
});
