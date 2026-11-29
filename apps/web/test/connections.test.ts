import { type FlightView, type FriendFlight, publicFlight } from "@jetward/core";
import { describe, expect, it } from "vitest";
import {
  connectionOf,
  connectionPill,
  connectionSpoken,
  connectionSub,
  connectionsAfter,
  connectionWords,
  formatLayover,
  legOf,
  previousLeg,
  spokenLayover,
} from "../src/flights/connections.ts";
import { friendView } from "../src/flights/friend-view.ts";
import { ARR, flight } from "./fixture.ts";

const MIN = 60;
const HOUR = 3600;

/** A leg that leaves `gap` seconds after the fixture flight lands (AMS to LHR), from `from`. */
const leg2 = (gap: number, over: Partial<FlightView> = {}): FlightView => {
  const f = flight({
    id: "f2",
    label: "BA 2",
    origin: { iata: "LHR", tz: "Europe/London", lat: 51.47, lon: -0.45 },
    dest: { iata: "JFK", tz: "America/New_York", lat: 40.64, lon: -73.78 },
    ...over,
  });
  f.state.times.gateDep = { scheduled: ARR + gap };
  f.state.times.gateArr = { scheduled: ARR + gap + 8 * HOUR };
  return f;
};

const LGW = { iata: "LGW", tz: "Europe/London", lat: 51.15, lon: -0.18 };

/** The words a row shows for a connection after the fixture flight, as the strip prints them. */
const read = (gap: number, over: Partial<FlightView> = {}) => {
  const c = connectionOf(flight(), leg2(gap, over));
  if (!c) throw new Error("no connection");
  const w = connectionWords(c);
  return {
    text: `${w.before}${w.strong}${w.after}`,
    pill: connectionPill(c)?.text ?? null,
    tone: connectionPill(c)?.tone ?? null,
    spoken: connectionSpoken(c),
  };
};

describe("the strip's words and name, per bucket", () => {
  it("missed: 'Lands 20 min after the next one leaves', a bad Missed pill", () => {
    expect(read(-20 * MIN)).toEqual({
      text: "Lands 20 min after the next one leaves",
      pill: "Missed",
      tone: "bad",
      spoken: "Connection missed: lands 20 minutes after the next flight leaves.",
    });
  });
  it("missed by over an hour reads in hours", () => {
    expect(read(-(HOUR + 5 * MIN)).text).toBe("Lands 1 h 05 after the next one leaves");
  });
  it("risky: a warn pill", () => {
    expect(read(35 * MIN)).toEqual({
      text: "35 min at LHR",
      pill: "Risky",
      tone: "warn",
      spoken: "Connection: 35 minutes at LHR, risky.",
    });
  });
  it("tight: 'Connection: 1 hour 5 minutes at LHR, tight.'", () => {
    expect(read(65 * MIN)).toEqual({
      text: "1 h 05 at LHR",
      pill: "Tight",
      tone: "warn",
      spoken: "Connection: 1 hour 5 minutes at LHR, tight.",
    });
  });
  it("normal: no pill, no word in the name", () => {
    expect(read(3 * HOUR + 10 * MIN)).toEqual({
      text: "3 h 10 at LHR",
      pill: null,
      tone: null,
      spoken: "Connection: 3 hours 10 minutes at LHR.",
    });
  });
  it("long: a neutral Long pill", () => {
    expect(read(11 * HOUR + 20 * MIN).pill).toBe("Long");
    expect(read(11 * HOUR + 20 * MIN).tone).toBe("neutral");
    expect(read(11 * HOUR + 20 * MIN).spoken).toBe("Connection: 11 hours 20 minutes at LHR, long.");
  });
  it("airport change: '9 h 40 · LHR to LGW' and a neutral Change airport pill", () => {
    const r = read(9 * HOUR + 40 * MIN, { origin: LGW });
    expect(r.text).toBe("9 h 40 · LHR to LGW");
    expect(r.pill).toBe("Change airport");
    expect(r.tone).toBe("neutral");
    expect(r.spoken).toBe("Connection: 9 hours 40 minutes from LHR to LGW, change airport.");
  });
  it("tight and risky win over a change of airport", () => {
    expect(read(60 * MIN, { origin: LGW }).pill).toBe("Tight");
    expect(read(30 * MIN, { origin: LGW }).pill).toBe("Risky");
  });
  it("a change of airport never reads Long on its own: it keeps its own word", () => {
    expect(read(11 * HOUR, { origin: LGW }).pill).toBe("Change airport");
  });
});

describe("the detail row's sub line", () => {
  const c = (gap: number) => {
    const x = connectionOf(flight(), leg2(gap));
    if (!x) throw new Error("no connection");
    return x;
  };
  it("'1 h 05 at LHR · lands 08:15'", () => {
    expect(connectionSub(c(65 * MIN), "08:15")).toBe("1 h 05 at LHR · lands 08:15");
    expect(connectionSub(c(65 * MIN), null)).toBe("1 h 05 at LHR");
  });
  it("a missed connection says when it landed and by how much", () => {
    expect(connectionSub(c(-20 * MIN), "08:15")).toBe("Lands 08:15, 20 min after this one leaves");
  });
});

describe("formatLayover", () => {
  it("reads 4 h 26, or minutes under an hour", () => {
    expect(formatLayover(4 * HOUR + 26 * MIN)).toBe("4 h 26");
    expect(formatLayover(2 * HOUR + 5 * MIN)).toBe("2 h 05");
    expect(formatLayover(45 * MIN)).toBe("45 min");
    expect(spokenLayover(4 * HOUR + 26 * MIN)).toBe("4 hours 26 minutes");
    expect(spokenLayover(HOUR)).toBe("1 hour");
    expect(spokenLayover(0)).toBe("0 minutes");
    expect(spokenLayover(59)).toBe("0 minutes");
  });
});

/* ---- Whose legs, and the list's adjacency ---- */

/** A friend's flight as a dressed row. */
function friendRow(
  who: string,
  base: FlightView,
  over: { id: string; label?: string; originIata?: string },
): FlightView {
  const src = flight({ ...base, id: over.id, label: over.label ?? base.label });
  const pf = publicFlight(src, who === "ada" ? "Ada" : "Bob");
  const item: FriendFlight = {
    friendId: who,
    friendName: pf.firstName,
    flightId: over.id,
    flight: over.originIata ? { ...pf, origin: { ...pf.origin, iata: over.originIata } } : pf,
    changedAt: 1,
    checkedAt: null,
    myLevel: null,
    friendDefaultLevel: "basics",
  };
  return friendView(item);
}

describe("legOf and connectionOf: whose legs", () => {
  it("your traveller rows are 'me'; a follower row is nobody's leg", () => {
    expect(legOf(flight())?.who).toBe("me");
    expect(legOf(flight({ role: "follower" }))).toBeNull();
  });
  it("a friend's row is that friend's leg", () => {
    expect(legOf(friendRow("ada", flight(), { id: "a1" }))?.who).toBe("ada");
  });
  it("never pairs across people, nor with a followed flight", () => {
    const ada1 = friendRow("ada", flight(), { id: "a1" });
    expect(connectionOf(ada1, leg2(HOUR))).toBeNull();
    expect(connectionOf(flight(), leg2(HOUR, { role: "follower" }))).toBeNull();
  });
});

describe("connectionsAfter (the list)", () => {
  // Ada's AMS-LHR then LHR-JFK, the same two legs as yours.
  const adaA = friendRow("ada", flight(), { id: "a1", label: "KL 1001" });
  const adaB = (() => {
    const b = leg2(2 * HOUR);
    return friendRow("ada", b, { id: "a2", label: "BA 2" });
  })();
  const bobB = (() => {
    const b = leg2(2 * HOUR);
    return friendRow("bob", b, { id: "b2", label: "BA 2" });
  })();

  it("your own adjacent legs get a strip, including a missed one", () => {
    expect(connectionsAfter([flight(), leg2(2 * HOUR)])[0]?.bucket).toBe("normal");
    expect(connectionsAfter([flight(), leg2(-10 * MIN)])[0]?.bucket).toBe("missed");
  });
  it("the last row has none", () => {
    expect(connectionsAfter([flight(), leg2(2 * HOUR)])[1]).toBeNull();
  });
  it("one friend's adjacent legs get a strip", () => {
    expect(connectionsAfter([adaA, adaB])[0]?.at).toBe("LHR");
  });
  it("two different friends' rows, or yours next to a friend's, get none", () => {
    expect(connectionsAfter([adaA, bobB])).toEqual([null, null]);
    expect(connectionsAfter([flight(), adaB])).toEqual([null, null]);
  });
  it("a row of someone else between two legs breaks the pair (adjacent rows only)", () => {
    const between = friendRow("bob", flight({ id: "x" }), { id: "b1" });
    expect(connectionsAfter([flight(), between, leg2(2 * HOUR)])).toEqual([null, null, null]);
  });
  it("a cancelled leg shows no strip", () => {
    const a = flight();
    a.state.status = "cancelled";
    expect(connectionsAfter([a, leg2(2 * HOUR)])[0]).toBeNull();
  });
});

describe("previousLeg (the detail row)", () => {
  const first = flight({ id: "f1", label: "MU 736" });
  const second = leg2(65 * MIN);

  it("finds the leg just before, with the connection", () => {
    const p = previousLeg(second, [second, first]);
    expect(p?.first.label).toBe("MU 736");
    expect(p?.connection.bucket).toBe("tight");
  });
  it("is null for the first leg, or when the legs don't connect", () => {
    expect(previousLeg(first, [first, second])).toBeNull();
    expect(previousLeg(leg2(13 * HOUR), [first, leg2(13 * HOUR)])).toBeNull();
  });
  it("only counts the same person's legs: a followed flight in between is skipped", () => {
    const followed = flight({ id: "fx", role: "follower" });
    followed.state.times.gateDep = { scheduled: ARR - 600 };
    const p = previousLeg(second, [first, followed, second]);
    expect(p?.first.id).toBe("f1");
  });
  it("works for a friend's legs, and never picks yours", () => {
    const adaFirst = friendRow("ada", flight(), { id: "a1", label: "MU 736" });
    const adaSecond = friendRow("ada", leg2(65 * MIN), { id: "a2", label: "BA 2" });
    const p = previousLeg(adaSecond, [first, adaFirst, adaSecond]);
    expect(p?.first.id).toBe("a1");
    expect(p?.connection.bucket).toBe("tight");
  });
});
