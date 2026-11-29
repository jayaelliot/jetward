import { describe, expect, it } from "vitest";
import {
  byName,
  expiryDay,
  friendSub,
  friendsErrorText,
  initialOf,
  sinceLabel,
} from "../src/lib/friends-model.ts";
import { matchRoute, tabFor } from "../src/lib/routes.ts";

describe("friends model", () => {
  it("writes the list sub line from what they see and your alert level", () => {
    expect(friendSub({ name: "Ada", theyCanSeeMe: true, alertLevel: "landed" })).toBe(
      "Sees your flights · Landed alerts",
    );
    expect(friendSub({ name: "Mei", theyCanSeeMe: true, alertLevel: "everything" })).toBe(
      "Sees your flights · Everything",
    );
    expect(friendSub({ name: "Tom", theyCanSeeMe: false, alertLevel: "none" })).toBe(
      "Hidden from Tom · No alerts",
    );
    expect(friendSub({ name: "Bo", theyCanSeeMe: true, alertLevel: "basics" })).toBe(
      "Sees your flights · Basics",
    );
  });
  it("takes the initial for the disc", () => {
    expect(initialOf("ada")).toBe("A");
    expect(initialOf("  Émile")).toBe("É");
    expect(initialOf("")).toBe("?");
  });
  it("says when you became friends", () => {
    expect(sinceLabel(Date.UTC(2026, 10, 15, 12))).toBe("Friends since Nov 2026");
  });
  it("names the expiry day", () => {
    const noon = new Date(2026, 10, 20, 12).getTime() / 1000;
    expect(expiryDay(noon)).toBe("Fri 20 Nov");
  });
  it("sorts by name, ignoring case", () => {
    const list = [
      { id: "3", name: "tom" },
      { id: "1", name: "Ada" },
      { id: "2", name: "Mei" },
    ];
    expect([...list].sort(byName).map((f) => f.name)).toEqual(["Ada", "Mei", "tom"]);
  });
  it("turns API codes into plain words", () => {
    expect(friendsErrorText("whatever", true)).toBe("Changing friends needs a connection");
    expect(friendsErrorText("own_invite", false)).toBe(
      "This is your own invite. Send it to a friend.",
    );
    expect(friendsErrorText("invite_invalid", false)).toMatch(/expired or was already used/);
    expect(friendsErrorText("server_error", false)).toBe("Couldn't save that. Try again.");
  });
});

describe("friends routes", () => {
  it("matches the friends list and one friend, both on the Settings tab", () => {
    expect(matchRoute("/settings/friends")).toEqual({
      name: "settings-section",
      section: "friends",
    });
    expect(matchRoute("/settings/friends/abc_-1")).toEqual({
      name: "settings-friend",
      id: "abc_-1",
    });
    expect(matchRoute("/settings/friends/a%20b/")).toEqual({
      name: "settings-friend",
      id: "a b",
    });
    expect(tabFor(matchRoute("/settings/friends/abc"))).toBe("/settings");
    expect(matchRoute("/settings/friends/a/b")).toEqual({ name: "not-found" });
  });
});
