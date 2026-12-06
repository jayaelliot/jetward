import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/data/db.ts", () => import("./fake-idb.ts").then((m) => m.dbModule()));

const { onSignOut, runSignOutResets } = await import("../src/data/sign-out.ts");
const fresh = await import("../src/pages/passport/fresh-stamps.ts");
const scroll = await import("../src/pages/passport/scroll-memo.ts");
const booklet = await import("../src/pages/passport/Booklet.tsx");
const where = await import("../src/pages/where/WhereCanIGo.tsx");

describe("sign-out hooks", () => {
  it("runs every registered reset, in order, and keeps going if one throws", () => {
    const log: string[] = [];
    onSignOut(() => log.push("a"));
    onSignOut(() => {
      throw new Error("boom");
    });
    onSignOut(() => log.push("b"));
    runSignOutResets();
    expect(log).toEqual(["a", "b"]);
  });
});

describe("module state is forgotten on sign-out", () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("scroll memo, fresh stamps, booklet cover and Where view all reset", () => {
    scroll.rememberPassportScroll(120);
    fresh.noteStamps(["DE"], "u1"); // first look: nothing stored, nothing pressed
    fresh.noteStamps(["DE", "US"], "u1");
    expect(fresh.isFreshStamp("US")).toBe(true);
    booklet.setBookletWasOpen(true);
    where.setLastWhereView("list");

    runSignOutResets();

    expect(scroll.takePassportScroll()).toBeNull();
    expect(fresh.isFreshStamp("US")).toBe(false);
    expect(booklet.getBookletWasOpen()).toBe(false);
    expect(where.getLastWhereView()).toBe("map");
  });
});
