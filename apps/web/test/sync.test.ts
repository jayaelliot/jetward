import type { FlightView, SyncResponse } from "@jetward/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb, resetFakeDb, rows } from "./fake-idb.ts";

vi.mock("../src/data/db.ts", () => import("./fake-idb.ts").then((m) => m.dbModule()));
vi.mock("@simplewebauthn/browser", () => ({
  startRegistration: async () => ({ id: "cred" }),
  startAuthentication: async () => ({ id: "cred" }),
}));

const { syncNow } = await import("../src/data/sync.ts");
const { registerPasskey, signIn } = await import("../src/data/auth.ts");
const { refreshMe } = await import("../src/lib/me.ts");
const { getState, setState } = await import("../src/data/store.ts");

let syncsStartedByTest: Promise<void>[] = [];

function startSync() {
  const sync = syncNow();
  syncsStartedByTest.push(sync);
  return sync;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function flight(id: string): FlightView {
  return {
    id,
    etag: "1",
    label: "KL 1521",
    marketing: null,
    carrier: "KL",
    number: "1521",
    depDate: "2026-12-03",
    origin: { iata: "AMS", tz: "Europe/Amsterdam", lat: 52.3, lon: 4.76 },
    dest: { iata: "LHR", tz: "Europe/London", lat: 51.47, lon: -0.45 },
    state: {
      status: "scheduled",
      times: { gateDep: { scheduled: 1 }, gateArr: {}, rwyDep: {}, rwyArr: {} },
      depTerminal: null,
      depGate: null,
      arrTerminal: null,
      arrGate: null,
      arrBelt: null,
      aircraftType: null,
      tail: null,
    },
    divertedTo: null,
    distanceKm: 370,
    inbound: null,
    adsb: null,
    lastCheckedAt: null,
    checkNowAt: null,
    manual: false,
    role: "traveller",
    booking: { seat: null, cabin: null, reason: null, notes: "A's PNR XYZ123", pnr: "XYZ123" },
    fieldTimes: {},
    createdAt: 1,
  };
}

const me = (id: string) => ({
  id,
  firstName: id,
  role: "member",
  homeTz: "Europe/Amsterdam",
  settings: {},
  passkeys: [],
  suggestSecondPasskey: false,
});

const empty = (cursor: number): SyncResponse => ({
  cursor,
  full: true,
  flights: [],
  removed: [],
  alerts: [],
});

/** Server: answers by path; `user` is whoever the session cookie belongs to. */
let user = "A";
let calls: string[] = [];
function server(path: string, init: RequestInit = {}) {
  const method = init.method ?? "GET";
  calls.push(`${method} ${path}`);
  if (path === "/api/me") return json(me(user));
  if (path.startsWith("/api/sync")) {
    const cursor = Number(new URL(path, "http://x").searchParams.get("cursor"));
    // The feed's cursor is global: a cursor that matches the head answers 304 whoever asks.
    if (cursor === 42) return new Response(null, { status: 304 });
    return json(empty(42));
  }
  if (path === "/api/auth/register/options") return json({ challengeId: "c", options: {} });
  if (path === "/api/auth/login/options") return json({ challengeId: "c", options: {} });
  return json({ ok: true });
}

/** User A's data on this device: a flight with booking details, an edit, the cursor. */
async function seedUserA() {
  await fakeDb.put("flights", flight("fa"));
  await fakeDb.put("meta", "A", "uid");
  await fakeDb.put("meta", 42, "cursor");
  await fakeDb.add("outbox", { kind: "patch", flightId: "fa", fields: { seat: "1A" }, times: {} });
  setState({ flights: [flight("fa")], pending: 1 });
}

beforeEach(() => {
  syncsStartedByTest = [];
  resetFakeDb();
  user = "A";
  calls = [];
  vi.stubGlobal("fetch", async (p: string, i?: RequestInit) => server(p, i));
  vi.stubGlobal("document", {
    visibilityState: "hidden",
    documentElement: { removeAttribute() {}, setAttribute() {} },
    querySelectorAll: () => [],
  });
  vi.stubGlobal("localStorage", { setItem() {}, getItem: () => null });
  setState({ flights: [], alerts: [], pending: 0, online: true });
});
afterEach(async () => {
  try {
    await Promise.all(syncsStartedByTest);
    await vi.waitFor(() => expect(getState().syncing).toBe(false));
  } finally {
    vi.unstubAllGlobals();
  }
});

describe("sync", () => {
  it("a sync that flushes the outbox updates the pending count", async () => {
    await fakeDb.put("meta", "A", "uid");
    await fakeDb.put("flights", flight("fa"));
    await fakeDb.add("outbox", {
      kind: "patch",
      flightId: "fa",
      fields: { seat: "1A" },
      times: {},
    });
    setState({ pending: 1 });
    await startSync();
    expect(rows("outbox")).toEqual([]);
    expect(getState().pending).toBe(0);
  });
});

describe("the on-device store belongs to one account", () => {
  it("claiming an invite on a device another account used starts from an empty store", async () => {
    await seedUserA();
    user = "B";
    await registerPasskey({ inviteToken: "tok", firstName: "B" });
    expect(rows("flights")).toEqual([]);
    expect(rows("outbox")).toEqual([]);
    expect(await fakeDb.get("meta", "cursor")).toBeUndefined();
    expect(getState().flights).toEqual([]);
    // A's queued edit was never sent with B's session.
    expect(calls.some((c) => c.startsWith("PATCH"))).toBe(false);
  });

  it("a session that changed to another user is caught before the first sync (cursor match)", async () => {
    await seedUserA();
    user = "B"; // e.g. signed in as B in another tab
    await startSync();
    expect(rows("flights")).toEqual([]);
    expect(getState().flights).toEqual([]);
    expect(calls.some((c) => c.startsWith("PATCH"))).toBe(false);
    expect(await fakeDb.get("meta", "uid")).toBe("B");
  });

  it("refreshing the profile as another user clears the previous user's data", async () => {
    await seedUserA();
    user = "B";
    await refreshMe();
    await vi.waitFor(() => expect(rows("flights")).toEqual([]));
    expect(getState().flights).toEqual([]);
  });

  it("signing in again as the same user keeps the edits waiting in the outbox", async () => {
    await seedUserA();
    await signIn();
    expect(rows("outbox")).toHaveLength(1);
    expect(rows("flights")).toHaveLength(1);
  });

  it("signing in as another user clears the store", async () => {
    await seedUserA();
    user = "B";
    await signIn();
    expect(rows("outbox")).toEqual([]);
    expect(rows("flights")).toEqual([]);
  });
});
