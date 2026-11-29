import { type FriendFlight, publicFlight } from "@jetward/core";
import { describe, expect, it } from "vitest";
import {
  friendHref,
  friendKey,
  friendView,
  inTheAir,
  isFriendView,
  mergeFriendFlights,
} from "../src/flights/friend-view.ts";
import { rowModel } from "../src/flights/row-model.ts";
import { matchRoute } from "../src/lib/routes.ts";
import { ARR, DEP, flight } from "./fixture.ts";

const H = 3600;
const ctx = { mode: "airport", homeTz: null } as const;

/** A friend's flight as the server sends it, made through the same `publicFlight` filter. */
function item(
  over: { id?: string; friend?: string; name?: string; landed?: number; status?: string } = {},
  base = flight(),
): FriendFlight {
  const f = flight({
    ...base,
    id: over.id ?? "f1",
    ...(over.landed != null || over.status
      ? {
          state: {
            ...base.state,
            status: (over.status ?? "arrived") as never,
            times: {
              ...base.state.times,
              ...(over.landed != null
                ? { rwyArr: { actual: over.landed }, gateArr: { actual: over.landed + 300 } }
                : {}),
            },
          },
        }
      : {}),
  });
  const name = over.name ?? "Ada";
  return {
    friendId: over.friend ?? "ada",
    friendName: name,
    flightId: f.id,
    flight: publicFlight(f, name),
    changedAt: DEP,
    checkedAt: DEP - H,
    myLevel: null,
    friendDefaultLevel: "landed",
  };
}

describe("friendView: a friend's flight as a read-only FlightView", () => {
  const v = friendView(item());

  it("carries the public fields and nothing private", () => {
    expect(v.label).toBe("KL 1001");
    expect(v.origin).toMatchObject({ iata: "AMS", tz: "Europe/Amsterdam" });
    expect(v.depDate).toBe("2026-11-10");
    expect(v.booking).toEqual({ seat: null, cabin: null, reason: null, notes: null, pnr: null });
    expect(v.marketing).toBeNull();
    expect(v.state.tail).toBeNull();
    expect(v.adsb).toBeNull();
    expect(v.track).toBeUndefined();
    expect(v.manual).toBe(false);
    expect(v.role).toBe("follower");
    expect(v.lastCheckedAt).toBe(DEP - H);
  });

  it("is tagged with the friend, and only then is it a friend view", () => {
    expect(v.friend).toEqual({ id: "ada", name: "Ada", myLevel: null, defaultLevel: "landed" });
    expect(isFriendView(v)).toBe(true);
    expect(isFriendView(flight())).toBe(false);
    expect(isFriendView(null)).toBe(false);
  });

  it("opens its own detail through /f/<id>/from/<friend>", () => {
    expect(friendHref("a/b", "ada")).toBe("/f/a%2Fb/from/ada");
    expect(matchRoute("/f/f1/from/ada")).toEqual({ name: "flight", id: "f1", friendId: "ada" });
    expect(matchRoute(friendHref("a/b", "x y"))).toEqual({
      name: "flight",
      id: "a/b",
      friendId: "x y",
    });
  });
});

describe("mergeFriendFlights: ordering, dedupe and the 6 h window", () => {
  const later = (id: string, hours: number, friend = "ada") => {
    const base = flight();
    const shift = hours * H;
    return item(
      { id, friend },
      flight({
        ...base,
        state: {
          ...base.state,
          times: {
            ...base.state.times,
            gateDep: { scheduled: DEP + shift },
            gateArr: { scheduled: ARR + shift },
          },
        },
      }),
    );
  };

  it("orders by departure time, then by friend and flight, whatever order the server used", () => {
    const out = mergeFriendFlights(
      [],
      [later("c", 9), later("a", 1), later("b", 5, "bob")],
      DEP - H,
    );
    expect(out.map((f) => f.id)).toEqual(["a", "b", "c"]);
  });

  it("drops a friend item when you already have your own row for the flight", () => {
    const own = [flight({ id: "a", role: "follower" })];
    const out = mergeFriendFlights(own, [later("a", 1), later("b", 2)], DEP - H);
    expect(out.map((f) => f.id)).toEqual(["b"]);
  });

  it("keeps two friends on one flight as two rows with different keys", () => {
    const out = mergeFriendFlights([], [later("a", 1, "ada"), later("a", 1, "bob")], DEP - H);
    expect(out).toHaveLength(2);
    expect(new Set(out.map(friendKey)).size).toBe(2);
  });

  it("keeps a landed flight until 6 h after landing on this device's clock, then drops it", () => {
    const landed = DEP + 2 * H;
    const it1 = item({ id: "l", landed });
    expect(mergeFriendFlights([], [it1], landed + 6 * H - 60)).toHaveLength(1);
    expect(mergeFriendFlights([], [it1], landed + 6 * H + 60)).toHaveLength(0);
  });

  it("a cancelled flight goes 6 h after the last change", () => {
    const c = item({ id: "c", status: "cancelled" }); // changedAt = DEP
    expect(mergeFriendFlights([], [c], DEP + 6 * H - 60)).toHaveLength(1);
    expect(mergeFriendFlights([], [c], DEP + 6 * H + 60)).toHaveLength(0);
  });
});

describe("friend rows in the list", () => {
  const v = friendView(item());

  it("has the name chip, no tag, and a name-first spoken label", () => {
    const m = rowModel(v, DEP - 5 * H, ctx);
    expect(m.friend).toEqual({ name: "Ada", initial: "A" });
    expect(m.tag).toBeNull();
    expect(m.ariaLabel.startsWith("Ada's flight, KL 1001")).toBe(true);
    expect(m.ariaLabel).not.toContain("following");
    expect(m.href).toBe("/f/f1/from/ada");
  });

  it("is never a past row: a landed friend flight shows as Landed, not a date", () => {
    const landed = friendView(item({ landed: DEP + 2 * H }));
    const m = rowModel(landed, DEP + 3 * H, ctx);
    expect(m.past).toBe(false);
    expect(m.rail).toEqual({ kind: "landed" });
  });

  it("your own rows keep their tag and no chip", () => {
    const own = rowModel(flight({ role: "follower" }), DEP - 5 * H, ctx);
    expect(own.friend).toBeNull();
    expect(own.tag).toBe("Following");
  });
});

describe("the home map draws friends only while in the air", () => {
  it("upcoming and landed friend routes are not drawn, a flight in the air is", () => {
    const base = flight();
    const air = friendView(
      item(
        { id: "air", status: "departed" },
        flight({
          ...base,
          state: {
            ...base.state,
            times: { ...base.state.times, gateDep: { scheduled: DEP, actual: DEP + 300 } },
          },
        }),
      ),
    );
    const up = friendView(item({ id: "up" }));
    const done = friendView(item({ id: "done", landed: DEP + 2 * H }));
    expect(inTheAir([up], DEP - 5 * H)).toEqual([]);
    expect(inTheAir([air, done], DEP + 3600).map((f) => f.id)).toEqual(["air"]);
    expect(inTheAir([done], DEP + 3 * H)).toEqual([]);
  });
});
