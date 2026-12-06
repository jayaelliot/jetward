import { describe, expect, it } from "vitest";
import { matchRoute, tabFor } from "../src/lib/routes.ts";

describe("matchRoute", () => {
  it("matches the fixed pages", () => {
    expect(matchRoute("/")).toEqual({ name: "flights" });
    expect(matchRoute("/alerts/")).toEqual({ name: "alerts" });
    expect(matchRoute("/admin")).toEqual({ name: "admin" });
    expect(matchRoute("/data-sources")).toEqual({ name: "data-sources" });
    expect(matchRoute("/settings")).toEqual({ name: "settings" });
  });
  it("matches the Passport route map and keeps it on the Passport tab", () => {
    expect(matchRoute("/passport/map")).toEqual({ name: "passport-map" });
    expect(matchRoute("/passport/map?year=2026")).toEqual({ name: "passport-map" });
    expect(tabFor(matchRoute("/passport/map"))).toBe("/passport");
    expect(matchRoute("/passport/other")).toEqual({ name: "not-found" });
  });
  it("matches the Where can I go page under the Passport tab", () => {
    expect(matchRoute("/passport/where")).toEqual({ name: "where" });
    expect(matchRoute("/passport/where/")).toEqual({ name: "where" });
    expect(tabFor(matchRoute("/passport/where"))).toBe("/passport");
  });
  it("matches the full-screen Where map under the Passport tab", () => {
    expect(matchRoute("/passport/where/map")).toEqual({ name: "where-map" });
    expect(matchRoute("/passport/where/map/")).toEqual({ name: "where-map" });
    expect(tabFor(matchRoute("/passport/where/map"))).toBe("/passport");
    expect(matchRoute("/passport/where/other")).toEqual({ name: "not-found" });
  });
  it("matches the Settings topics and keeps them on the Settings tab", () => {
    expect(matchRoute("/settings/notifications")).toEqual({
      name: "settings-section",
      section: "notifications",
    });
    expect(matchRoute("/settings/account/")).toEqual({
      name: "settings-section",
      section: "account",
    });
    expect(matchRoute("/settings/share-links")).toEqual({
      name: "settings-section",
      section: "share-links",
    });
    expect(matchRoute("/settings/data")).toEqual({
      name: "settings-section",
      section: "data",
    });
    expect(tabFor(matchRoute("/settings/data"))).toBe("/settings");
    expect(tabFor(matchRoute("/settings/units"))).toBe("/settings");
    expect(matchRoute("/settings/nope")).toEqual({ name: "redirect", to: "/settings" });
    expect(matchRoute("/settings/a/b")).toEqual({ name: "not-found" });
  });
  it("sends the old map tab home", () => {
    expect(matchRoute("/map")).toEqual({ name: "redirect", to: "/" });
    expect(tabFor(matchRoute("/map"))).toBeNull();
  });
  it("matches flight and invite paths and ignores query and hash", () => {
    expect(matchRoute("/f/abc123?x=1#y")).toEqual({ name: "flight", id: "abc123" });
    expect(matchRoute("/invite/tok%20en")).toEqual({ name: "invite", token: "tok en" });
  });
  it("does not match nested or empty ids", () => {
    expect(matchRoute("/f/")).toEqual({ name: "not-found" });
    expect(matchRoute("/f/a/b")).toEqual({ name: "not-found" });
    expect(matchRoute("/nope")).toEqual({ name: "not-found" });
  });
  it("highlights the right tab", () => {
    expect(tabFor(matchRoute("/f/x"))).toBe("/");
    expect(tabFor(matchRoute("/admin"))).toBe("/settings");
    expect(tabFor(matchRoute("/invite/t"))).toBeNull();
  });
});
