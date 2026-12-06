import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb, resetFakeDb, rows } from "./fake-idb.ts";

vi.mock("../src/data/db.ts", () => import("./fake-idb.ts").then((m) => m.dbModule()));

const P = await import("../src/data/passports.ts");
const { setState } = await import("../src/data/store.ts");

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

interface Call {
  method: string;
  path: string;
  body: unknown;
}
let calls: Call[];

beforeEach(() => {
  resetFakeDb();
  P.resetPassports();
  setState({ online: true });
  calls = [];
  vi.stubGlobal("fetch", async (path: string, init: RequestInit = {}) => {
    const call: Call = {
      method: init.method ?? "GET",
      path,
      body: init.body ? JSON.parse(String(init.body)) : null,
    };
    calls.push(call);
    return json({ countries: (call.body as { countries: string[] }).countries });
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("passports store", () => {
  it("shows the cached list offline, before any network", async () => {
    await fakeDb.put("meta", ["DE", "US"], "passports");
    expect(P.passportsReady()).toBe(false);
    await P.loadCachedPassports();
    expect(P.passportsReady()).toBe(true);
    expect([...P.getPassports()]).toEqual(["DE", "US"]);
    expect(calls).toEqual([]);
  });

  it("starts empty and ready when nothing is cached", async () => {
    await P.loadCachedPassports();
    expect(P.passportsReady()).toBe(true);
    expect([...P.getPassports()]).toEqual([]);
  });

  it("does not let a late cache read overwrite what the server said", async () => {
    await fakeDb.put("meta", ["JP"], "passports");
    const loading = P.loadCachedPassports();
    P.adoptPassports(["de", "DE", "us"]);
    await loading;
    expect([...P.getPassports()]).toEqual(["DE", "US"]);
    await vi.waitFor(() => expect(rows("meta")).toEqual([["DE", "US"]]));
  });

  it("saves with PUT, keeps the server's answer and updates the cache", async () => {
    await P.loadCachedPassports();
    expect(await P.setPassports(["de", "US"])).toBe("ok");
    expect(calls).toEqual([
      { method: "PUT", path: "/api/me/passports", body: { countries: ["DE", "US"] } },
    ]);
    expect([...P.getPassports()]).toEqual(["DE", "US"]);
    await vi.waitFor(() => expect(rows("meta")).toEqual([["DE", "US"]]));
  });

  it("refuses a fourth passport without calling the server", async () => {
    expect(await P.setPassports(["DE", "US", "JP", "BE"])).toBe("too_many_passports");
    expect(calls).toEqual([]);
  });

  it("does not touch the network offline and keeps the list", async () => {
    P.adoptPassports(["DE"]);
    setState({ online: false });
    expect(await P.setPassports([])).toBe("offline");
    expect(calls).toEqual([]);
    expect([...P.getPassports()]).toEqual(["DE"]);
  });

  it("maps a failed request to offline, and server errors to their code", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("Failed to fetch");
    });
    expect(await P.setPassports(["DE"])).toBe("offline");
    vi.stubGlobal("fetch", async () => json({ error: "bad_country" }, 400));
    expect(await P.setPassports(["DE"])).toBe("bad_country");
    vi.stubGlobal("fetch", async () => json({ error: "boom" }, 500));
    expect(await P.setPassports(["DE"])).toBe("error");
    expect([...P.getPassports()]).toEqual([]);
  });

  it("applies two quick edits in order, each to the latest list", async () => {
    P.adoptPassports(["DE", "US"]);
    const first = P.setPassports((cur) => cur.filter((c) => c !== "DE"));
    const second = P.setPassports((cur) => cur.filter((c) => c !== "US"));
    expect(await Promise.all([first, second])).toEqual(["ok", "ok"]);
    expect(calls.map((c) => c.body)).toEqual([{ countries: ["US"] }, { countries: [] }]);
    expect([...P.getPassports()]).toEqual([]);
  });

  it("forgets everything on reset", () => {
    P.adoptPassports(["DE"]);
    P.resetPassports();
    expect([...P.getPassports()]).toEqual([]);
    expect(P.passportsReady()).toBe(false);
  });
});
