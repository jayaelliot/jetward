import { describe, expect, it } from "vitest";
import {
  buildRouteData,
  emphasisOf,
  HOME_MAX_ROUTES,
  modeSizes,
  routeLayerSpecs,
  selectHomeFlights,
} from "../src/map/route-layers.ts";
import { DEP, flight } from "./fixture.ts";

const DAY = 86_400;

function at(id: string, depAt: number) {
  const f = flight({ id });
  f.state.times.gateDep = { scheduled: depAt };
  f.state.times.rwyDep = { scheduled: depAt + 600 };
  f.state.times.rwyArr = { scheduled: depAt + 4200 };
  f.state.times.gateArr = { scheduled: depAt + 4500 };
  return f;
}

describe("selectHomeFlights", () => {
  const now = DEP - DAY;
  it("takes the next 30 days, at most 8, in departure order", () => {
    const fs = Array.from({ length: 12 }, (_, i) => at(`f${i}`, now + (12 - i) * DAY));
    const picked = selectHomeFlights(fs, now);
    expect(picked).toHaveLength(HOME_MAX_ROUTES);
    expect(picked.map((f) => f.id)).toEqual(["f11", "f10", "f9", "f8", "f7", "f6", "f5", "f4"]);
  });
  it("leaves out flights past 30 days, past flights and cancelled ones", () => {
    const far = at("far", now + 31 * DAY);
    const gone = at("gone", now - 3 * DAY);
    gone.state.status = "arrived";
    gone.state.times.gateArr.actual = now - 3 * DAY + 4500;
    const off = at("off", now + DAY);
    off.state.status = "cancelled";
    expect(selectHomeFlights([far, gone, off], now)).toEqual([]);
  });
  it("always includes a flight under way, even with 8 others coming", () => {
    const live = at("live", now - 1800);
    live.state.times.gateDep.actual = now - 1800;
    live.state.times.rwyDep.actual = now - 1200;
    const others = Array.from({ length: 9 }, (_, i) => at(`f${i}`, now + (i + 1) * DAY));
    const picked = selectHomeFlights([...others, live], now);
    expect(picked.map((f) => f.id)).toContain("live");
    expect(picked).toHaveLength(HOME_MAX_ROUTES + 1);
    expect(emphasisOf(picked, now)).toBe("live");
  });
  it("emphasises the next flight when nothing is under way", () => {
    const picked = selectHomeFlights([at("b", now + 2 * DAY), at("a", now + DAY)], now);
    expect(emphasisOf(picked, now)).toBe("a");
  });
});

describe("buildRouteData", () => {
  it("draws a dotted route and two airports before departure, no plane", () => {
    const d = buildRouteData([flight()], DEP - DAY, "f1");
    expect(d.lines.features.map((f) => f.properties.kind)).toEqual(["todo"]);
    expect(d.apts.features.map((f) => f.properties.iata).sort()).toEqual(["AMS", "LHR"]);
    expect(d.planes.features).toHaveLength(0);
    expect(d.coords.length).toBeGreaterThan(1);
  });
  it("splits a live route at the plane: flown solid, the rest dotted", () => {
    const f = flight();
    f.state.times.gateDep.actual = DEP;
    f.state.times.rwyDep.actual = DEP + 600;
    const d = buildRouteData([f], DEP + 2400, "f1");
    expect(d.lines.features.map((x) => x.properties.kind).sort()).toEqual(["done", "todo"]);
    expect(d.planes.features).toHaveLength(1);
    expect(d.planes.features[0]?.properties.heading).toBeTypeOf("number");
  });
  it("dims everything but the emphasised flight and sorts its airports first", () => {
    const a = flight({ id: "a" });
    const b = flight({
      id: "b",
      origin: { iata: "CDG", tz: "Europe/Paris", lat: 49.01, lon: 2.55 },
      dest: { iata: "FRA", tz: "Europe/Berlin", lat: 50.03, lon: 8.57 },
    });
    const d = buildRouteData([a, b], DEP - DAY, "a");
    const dim = Object.fromEntries(
      d.lines.features.map((f) => [f.properties.id, f.properties.dim]),
    );
    expect(dim).toEqual({ a: false, b: true });
    const sort = Object.fromEntries(
      d.apts.features.map((f) => [f.properties.iata, f.properties.sort]),
    );
    expect(sort).toEqual({ AMS: 0, LHR: 0, CDG: 1, FRA: 1 });
  });
  it("its key only changes when something drawn changes", () => {
    const k1 = buildRouteData([flight()], DEP - DAY, "f1").key;
    expect(buildRouteData([flight()], DEP - DAY + 60, "f1").key).toBe(k1);
    expect(buildRouteData([flight()], DEP - DAY, "other").key).not.toBe(k1);
  });
  it("ends a diverted flight at its diversion airport when it can place it", () => {
    const f = flight();
    f.state.status = "diverted";
    f.divertedTo = "BRU";
    const d = buildRouteData([f], DEP + DAY, "f1");
    expect(d.apts.features.map((x) => x.properties.iata).sort()).toEqual(["AMS", "BRU"]);
    const end = d.lines.features[0]?.geometry.coordinates.at(-1);
    expect(end?.[0]).toBeCloseTo(4.4844, 3);
    expect(end?.[1]).toBeCloseTo(50.9014, 3);
    f.divertedTo = "ZZZ"; // not in the bundled data: the planned route stays
    const planned = buildRouteData([f], DEP + DAY, "f1");
    expect(planned.apts.features.map((x) => x.properties.iata).sort()).toEqual(["AMS", "LHR"]);
  });
  it("skips flights without coordinates", () => {
    const f = flight({
      origin: { iata: "ZZZ", tz: "UTC", lat: null, lon: null },
    });
    expect(buildRouteData([f], DEP - DAY, null).lines.features).toHaveLength(0);
  });
});

describe("routeLayerSpecs", () => {
  const p = {
    sea: "#000",
    land: "#000",
    line: "#000",
    grid: "#000",
    label: "#000",
    labelStrong: "#000",
    halo: "#000",
    route: "#00f",
    routeTodo: "#777",
    aptFill: "#fff",
    aptRing: "#000",
  };
  it("uses the home and detail sizes", () => {
    const home = routeLayerSpecs(p, "home");
    const detail = routeLayerSpecs(p, "detail");
    expect(home.routes[0]?.paint["line-width"]).toBe(1.6);
    expect(detail.routes[0]?.paint["line-width"]).toBe(2);
    expect(home.routes[0]?.paint["line-dasharray"]).toEqual([0.1, 3]);
    expect(home.top.map((l) => l.id)).toEqual(["lf-apt", "lf-apt-label", "lf-apt-hit", "lf-plane"]);
  });
  it("reserves each airport disc for label placement, above the labels", () => {
    const hit = routeLayerSpecs(p, "home").top.find((l) => l.id === "lf-apt-hit") as
      | { layout: Record<string, unknown>; paint: Record<string, unknown> }
      | undefined;
    expect(hit?.layout["icon-allow-overlap"]).toBe(true);
    expect(hit?.layout["icon-ignore-placement"]).toBe(false);
    expect(hit?.paint["icon-opacity"]).toBe(0);
    // Disc r 5 + ring: the collider is 13 px on home, 10 px on detail (a 16 px image).
    expect((hit?.layout["icon-size"] as number) * 16).toBeCloseTo(13);
    expect(modeSizes("detail").hit * 16).toBeCloseTo(10);
  });
});
