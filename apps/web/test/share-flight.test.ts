import { describe, expect, it } from "vitest";
import { canShare, sharingLine, visibleToFriends } from "../src/flights/share-flight.ts";
import { ARR, DEP, flight } from "./fixture.ts";

const H = 3600;

describe("canShare", () => {
  const f = flight();

  it("is for the traveller on an upcoming or live flight", () => {
    expect(canShare(f, DEP - 5 * H)).toBe(true);
    expect(canShare(f, DEP + H)).toBe(true);
  });

  it("is not for someone who only follows the flight", () => {
    expect(canShare(flight({ role: "follower" }), DEP - 5 * H)).toBe(false);
  });

  it("is not for a flight added offline and not yet on the server", () => {
    expect(canShare(flight({ id: "tmp-1" }), DEP - 5 * H)).toBe(false);
  });

  it("ends 24 h after landing", () => {
    const landed = flight({
      state: {
        ...f.state,
        status: "arrived",
        times: { ...f.state.times, rwyArr: { actual: ARR - 300 }, gateArr: { actual: ARR } },
      },
    });
    expect(canShare(landed, ARR + 23 * H)).toBe(true);
    expect(canShare(landed, ARR + 25 * H)).toBe(false);
  });

  it("counts a cancelled flight from its scheduled departure", () => {
    const cancelled = flight({ state: { ...f.state, status: "cancelled" } });
    expect(canShare(cancelled, DEP + 23 * H)).toBe(true);
    expect(canShare(cancelled, DEP + 25 * H)).toBe(false);
  });
});

describe("sharingLine", () => {
  const base = { hidden: false, friends: 3, link: true, friendsVisible: true };

  it("says who can see it and whether a link is on", () => {
    expect(sharingLine(base)).toBe("Shared with 3 friends · 1 link on");
    expect(sharingLine({ ...base, friends: 1, link: false })).toBe("Shared with 1 friend");
  });

  it("says Hidden from friends when the flight is hidden", () => {
    expect(sharingLine({ ...base, hidden: true, link: false })).toBe("Hidden from friends");
    expect(sharingLine({ ...base, hidden: true })).toBe("Hidden from friends · 1 link on");
  });

  it("is only the link without friends, and empty with neither", () => {
    expect(sharingLine({ ...base, friends: 0 })).toBe("1 link on");
    expect(sharingLine({ ...base, friends: 0, link: false })).toBeNull();
    expect(sharingLine({ ...base, friends: undefined, link: false })).toBeNull();
  });

  it("leaves friends out once the flight is no longer visible to them", () => {
    expect(sharingLine({ ...base, friendsVisible: false })).toBe("1 link on");
  });
});

describe("visibleToFriends", () => {
  const f = flight();
  const landed = (over: object = {}) =>
    flight({
      state: {
        ...f.state,
        status: "arrived",
        times: { ...f.state.times, rwyArr: { actual: ARR - 300 }, gateArr: { actual: ARR } },
      },
      ...over,
    });

  it("is the traveller's tracked flight until 6 h after landing", () => {
    expect(visibleToFriends(f, DEP - 5 * H)).toBe(true);
    expect(visibleToFriends(landed(), ARR - 300 + 5 * H)).toBe(true);
    expect(visibleToFriends(landed(), ARR - 300 + 7 * H)).toBe(false);
  });

  it("is not for followed, manual or not-yet-saved flights", () => {
    expect(visibleToFriends(flight({ role: "follower" }), DEP - 5 * H)).toBe(false);
    expect(visibleToFriends(flight({ manual: true }), DEP - 5 * H)).toBe(false);
    expect(visibleToFriends(flight({ id: "tmp-1" }), DEP - 5 * H)).toBe(false);
  });
});
