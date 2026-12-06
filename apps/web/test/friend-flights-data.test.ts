import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { type FriendFlight, publicFlight } from "@jetward/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetFakeDb } from "./fake-idb.ts";
import { DEP, flight } from "./fixture.ts";

vi.mock("../src/data/db.ts", () => import("./fake-idb.ts").then((m) => m.dbModule()));

const mod = await import("../src/data/friend-flights.ts");
const { runSignOutResets } = await import("../src/data/sign-out.ts");
const { getMeta, clearAll } = await import("../src/data/db.ts");
const { setState } = await import("../src/data/store.ts");

const sample = (id: string): FriendFlight => ({
  friendId: "ada",
  friendName: "Ada",
  flightId: id,
  flight: publicFlight(flight({ id }), "Ada"),
  changedAt: DEP,
  checkedAt: null,
  myLevel: null,
  friendDefaultLevel: "landed",
});

function answer(flights: FriendFlight[]) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ flights }), { status: 200 })),
  );
}

describe("friend flights on the device (offline cache)", () => {
  beforeEach(() => {
    resetFakeDb();
    setState({ online: true });
    runSignOutResets();
    vi.unstubAllGlobals();
  });

  it("keeps the last server answer in the on-device store", async () => {
    answer([sample("a"), sample("b")]);
    await mod.refreshFriendFlights();
    expect(mod.getFriendFlights().map((i) => i.flightId)).toEqual(["a", "b"]);
    const saved = await getMeta<{ items: FriendFlight[] } | null>("friendFlights", null);
    expect(saved?.items.map((i) => i.flightId)).toEqual(["a", "b"]);
  });

  it("shows the saved list when the app opens offline, and a failed refresh keeps it", async () => {
    answer([sample("a")]);
    await mod.refreshFriendFlights();
    // A new session of the app: memory is empty, the store still has the copy.
    runSignOutResets();
    expect(mod.getFriendFlights()).toEqual([]);
    await mod.loadCachedFriendFlights();
    expect(mod.getFriendFlights().map((i) => i.flightId)).toEqual(["a"]);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("offline");
      }),
    );
    await mod.refreshFriendFlights();
    expect(mod.getFriendFlights().map((i) => i.flightId)).toEqual(["a"]);
  });

  it("the cache never overwrites a newer server answer", async () => {
    answer([sample("fresh")]);
    await mod.refreshFriendFlights();
    await mod.loadCachedFriendFlights();
    expect(mod.getFriendFlights().map((i) => i.flightId)).toEqual(["fresh"]);
  });

  it("is forgotten on sign-out, in memory and in the store", async () => {
    answer([sample("a")]);
    await mod.refreshFriendFlights();
    runSignOutResets();
    expect(mod.getFriendFlights()).toEqual([]);
    await clearAll(); // the sign-out wipe of the on-device store
    expect(await getMeta("friendFlights", null)).toBeNull();
  });

  it("a removed friend's flights leave the list and the saved copy at once", async () => {
    answer([sample("a")]);
    await mod.refreshFriendFlights();
    await mod.dropFriendFlights("ada");
    expect(mod.getFriendFlights()).toEqual([]);
    const saved = await getMeta<{ items: FriendFlight[] } | null>("friendFlights", null);
    expect(saved?.items).toEqual([]);
  });

  it("changing the level for one flight shows at once in the list", async () => {
    answer([sample("a")]);
    await mod.refreshFriendFlights();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 200 })),
    );
    await mod.setFriendFlightLevel({ friendId: "ada", flightId: "a" }, "everything");
    expect(mod.getFriendFlights()[0]?.myLevel).toBe("everything");
    await mod.setFriendFlightLevel({ friendId: "ada", flightId: "a" }, null);
    expect(mod.getFriendFlights()[0]?.myLevel).toBeNull();
  });
});

/** Everything under a folder, as source text. */
function sources(dir: string): [string, string][] {
  const out: [string, string][] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...sources(path));
    else if (/\.(ts|tsx)$/.test(name)) out.push([path, readFileSync(path, "utf8")]);
  }
  return out;
}

describe("friends' flights never reach the Passport, stats, visa or Records", () => {
  const root = join(import.meta.dirname, "../src");
  const dirs = ["pages/passport", "pages/where", "ref"];
  const files = [
    ...dirs.flatMap((d) => sources(join(root, d))),
    ...["map/passport-layers.ts", "map/visa-layers.ts", "map/route-geo.ts"].map(
      (f): [string, string] => [f, readFileSync(join(root, f), "utf8")],
    ),
  ];

  it("no Passport, Where or stats code imports the friend modules", () => {
    expect(files.length).toBeGreaterThan(20);
    for (const [path, text] of files) {
      expect(text, path).not.toMatch(/friend-flights|friend-view|FriendFlight|FriendView/);
    }
  });

  it("the Passport reads only the user's own synced flights (selectFlights)", () => {
    const readers = files.filter(([, t]) => /selectFlights|useStore\(/.test(t));
    expect(readers.length).toBeGreaterThan(0);
    // The friend list lives in its own store, never in the one the Passport reads.
    const store = readFileSync(join(root, "data/store.ts"), "utf8");
    expect(store).not.toMatch(/friend/i);
  });
});
