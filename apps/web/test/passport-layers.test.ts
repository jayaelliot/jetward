import { describe, expect, it } from "vitest";
import {
  type BubbleCandidate,
  bubbleRadius,
  buildPassportData,
  DIM_OPACITY,
  distanceToLine,
  dotRadius,
  EMPTY_PASSPORT,
  labelAlways,
  lineHittable,
  PP,
  PP_CLUSTER_LAYER_IDS,
  PP_LAYER_IDS,
  PP_PLAIN_LAYER_IDS,
  passportLayerSpecs,
  passportLayerVisibility,
  passportPaintOps,
  passportSceneOf,
  pickTap,
  pickTarget,
  routeKey,
  routeLook,
  SELECTED_EXTRA_PX,
  selectionCodes,
  selectionStates,
} from "../src/map/passport-layers.ts";
import type { MapAirport, MapRoute } from "../src/pages/passport/route-map.ts";

const palette = {
  sea: "#aab",
  land: "#fff",
  line: "#ccc",
  grid: "#ddd",
  label: "#666",
  labelStrong: "#111",
  halo: "#fafafa",
  route: "#007aff",
  routeTodo: "#777",
  aptFill: "#fff",
  aptRing: "#111",
};

const AMS = { lat: 52.31, lon: 4.76 };
const LHR = { lat: 51.47, lon: -0.45 };
const LAX = { lat: 33.94, lon: -118.41 };
const SYD = { lat: -33.95, lon: 151.18 };

const route = (
  a: string,
  b: string,
  ll: Record<string, typeof AMS>,
  over: Partial<MapRoute> = {},
) =>
  ({
    a,
    b,
    aLatLon: ll[a] ?? null,
    bLatLon: ll[b] ?? null,
    count: 1,
    widthPx: 1.3,
    touchesHome: a === "AMS" || b === "AMS",
    ...over,
  }) satisfies MapRoute;

const apt = (iata: string, c: typeof AMS, weight = 1): MapAirport => ({ iata, ...c, weight });

const EU = { AMS, LHR };
const euScene = () =>
  passportSceneOf(
    [route("AMS", "LHR", EU, { count: 8, widthPx: 3 })],
    [apt("AMS", AMS, 9), apt("LHR", LHR, 8)],
    "AMS",
  );

describe("passport map data", () => {
  it("makes one line per route with feature id, width and the pair", () => {
    const d = buildPassportData(euScene());
    expect(d.lines.features).toHaveLength(1);
    const f = d.lines.features[0];
    expect(f?.properties).toMatchObject({
      id: "AMS-LHR",
      rk: "AMS-LHR",
      a: "AMS",
      b: "LHR",
      w: 3,
      op: 1,
      kind: "gc",
      hs: 0,
    });
    expect(f?.geometry.coordinates.length).toBeGreaterThan(2);
    expect(routeKey({ a: "AMS", b: "LHR" })).toBe("AMS-LHR");
  });

  it("draws a recorded route as its great circle plus invisible-at-rest strands", () => {
    const r = route("AMS", "LHR", EU, {
      count: 2,
      widthPx: 2,
      paths: [
        [
          [4.76, 52.31],
          [2, 52],
          [-0.45, 51.47],
        ],
        [
          [4.76, 52.31],
          [2.5, 51.5],
          [-0.45, 51.47],
        ],
      ],
    });
    const d = buildPassportData(passportSceneOf([r], [apt("AMS", AMS), apt("LHR", LHR)], "AMS"));
    const byId = Object.fromEntries(d.lines.features.map((f) => [f.properties.id, f.properties]));
    expect(Object.keys(byId).sort()).toEqual(["AMS-LHR", "AMS-LHR#0", "AMS-LHR#1"]);
    // The great circle carries the weight of the count and says it has strands.
    expect(byId["AMS-LHR"]).toMatchObject({ kind: "gc", hs: 1, w: 2, op: 0.75, rk: "AMS-LHR" });
    for (const id of ["AMS-LHR#0", "AMS-LHR#1"]) {
      expect(byId[id]).toMatchObject({ kind: "strand", hs: 1, w: 1.5, op: 0.9, rk: "AMS-LHR" });
    }
  });

  it("a route without recorded paths is one great circle with no strands", () => {
    const f = buildPassportData(euScene()).lines.features;
    expect(f).toHaveLength(1);
    expect(f[0]?.properties).toMatchObject({ kind: "gc", hs: 0 });
  });

  it("skips routes without both coordinates", () => {
    const r = route("AMS", "XXX", EU);
    const d = buildPassportData(passportSceneOf([r], [apt("AMS", AMS)], "AMS"));
    expect(d.lines.features).toHaveLength(0);
  });

  it("orders least flown first so the busiest draw on top", () => {
    const ll = { AMS, LHR, LAX };
    const d = buildPassportData(
      passportSceneOf(
        [
          route("AMS", "LAX", ll, { count: 5 }),
          route("AMS", "LHR", ll, { count: 1 }),
          route("LAX", "LHR", ll, { count: 3 }),
        ],
        [apt("AMS", AMS), apt("LHR", LHR), apt("LAX", LAX)],
        "AMS",
      ),
    );
    expect(d.lines.features.map((f) => f.properties.id)).toEqual(["AMS-LHR", "LAX-LHR", "AMS-LAX"]);
  });

  it("keeps a Pacific crossing in one piece and centres on the Pacific", () => {
    const ll = { LAX, SYD };
    const d = buildPassportData(
      passportSceneOf([route("LAX", "SYD", ll)], [apt("LAX", LAX), apt("SYD", SYD)], "LAX"),
    );
    // Unwrapped: no step between two points is more than half a turn.
    const pts = d.lines.features[0]?.geometry.coordinates ?? [];
    expect(pts.length).toBeGreaterThan(10);
    for (let i = 1; i < pts.length; i++) {
      expect(Math.abs((pts[i]?.[0] ?? 0) - (pts[i - 1]?.[0] ?? 0))).toBeLessThan(180);
    }
    // Centre opposite the empty stretch: in the Pacific, so the whole path sits within +-180 of it.
    expect(Math.abs(d.centerLon)).toBeGreaterThan(120);
    for (const [lon] of d.coords) {
      expect(Math.abs(lon - d.centerLon)).toBeLessThan(180);
    }
  });

  it("frames the airports, not the far side of a seam-crossing arc", () => {
    // AMS, Tokyo and San Francisco: NRT-SFO crosses the seam, and its far end (the other copy of
    // SFO) must not widen the camera's box beyond the airports.
    const NRT = { lat: 35.76, lon: 140.39 };
    const SFO = { lat: 37.62, lon: -122.38 };
    const ll = { AMS, NRT, SFO };
    const d = buildPassportData(
      passportSceneOf(
        [route("AMS", "SFO", ll), route("AMS", "NRT", ll), route("NRT", "SFO", ll)],
        [apt("AMS", AMS), apt("NRT", NRT), apt("SFO", SFO)],
        "AMS",
      ),
    );
    const lons = d.coords.map((c) => c[0]);
    const aptLons = d.apts.features.map((f) => f.geometry.coordinates[0]);
    expect(Math.min(...lons)).toBe(Math.min(...aptLons));
    expect(Math.max(...lons)).toBe(Math.max(...aptLons));
    expect(Math.max(...lons) - Math.min(...lons)).toBeLessThan(360);
  });

  it("builds airports with visits, a sort key that puts busy ones and home first", () => {
    const d = buildPassportData(euScene());
    const byCode = Object.fromEntries(
      d.apts.features.map((f) => [f.properties.iata, f.properties]),
    );
    expect(byCode.AMS).toMatchObject({ home: true, visits: 9, r: 6, top: true });
    expect(byCode.LHR).toMatchObject({ home: false, visits: 8, sort: -8, r: 4, top: true });
    expect(byCode.AMS?.sort).toBeLessThan(byCode.LHR?.sort ?? 0);
  });

  it("an empty scene draws nothing", () => {
    const d = buildPassportData(EMPTY_PASSPORT);
    expect(d.lines.features).toHaveLength(0);
    expect(d.apts.features).toHaveLength(0);
    expect(d.coords).toHaveLength(0);
  });

  it("changes its key with the content", () => {
    const a = euScene();
    const b = passportSceneOf(
      [route("AMS", "LHR", EU, { count: 9, widthPx: 3 })],
      [apt("AMS", AMS, 9), apt("LHR", LHR, 8)],
      "AMS",
    );
    expect(a.key).not.toBe(b.key);
    expect(a.key).toBe(euScene().key);
  });
});

describe("selection states", () => {
  const ll = { AMS, LHR, LAX };
  const scene = passportSceneOf(
    [route("AMS", "LHR", ll, { count: 4 }), route("AMS", "LAX", ll), route("LAX", "LHR", ll)],
    [apt("AMS", AMS), apt("LHR", LHR), apt("LAX", LAX)],
    "AMS",
  );
  const data = buildPassportData(scene);
  const plain = { sel: false, dim: false, code: true };
  const line = (o: { sel?: boolean; dim?: boolean; strands?: boolean }) => ({
    sel: false,
    dim: false,
    strands: false,
    ...o,
  });

  it("nothing selected: feature-state maps are empty", () => {
    const s = selectionStates(data, null);
    expect(s.routes.size).toBe(0);
    expect(s.apts.size).toBe(0);
  });

  it("a route: it is selected, the rest dim, its two airports stay full", () => {
    const s = selectionStates(data, { kind: "route", key: "AMS-LHR" });
    expect(s.routes.get("AMS-LHR")).toEqual(line({ sel: true, strands: true }));
    expect(s.routes.get("AMS-LAX")).toEqual(line({ dim: true }));
    expect(s.routes.get("LAX-LHR")).toEqual(line({ dim: true }));
    expect([...s.strandRoutes]).toEqual(["AMS-LHR"]);
    expect(s.apts.get("AMS")).toEqual(plain);
    expect(s.apts.get("LHR")).toEqual(plain);
    expect(s.apts.get("LAX")).toEqual({ sel: false, dim: true, code: false });
  });

  it("an airport: ringed, its routes and their far ends stay full, the rest dim", () => {
    const s = selectionStates(data, { kind: "airport", iata: "LAX" });
    expect(s.apts.get("LAX")).toEqual({ sel: true, dim: false, code: true });
    expect(s.apts.get("AMS")).toEqual(plain);
    expect(s.apts.get("LHR")).toEqual(plain);
    expect(s.routes.get("AMS-LAX")).toEqual(line({ strands: true }));
    expect(s.routes.get("LAX-LHR")).toEqual(line({ strands: true }));
    expect(s.routes.get("AMS-LHR")).toEqual(line({ dim: true }));
    expect([...s.strandRoutes].sort()).toEqual(["AMS-LAX", "LAX-LHR"]);
  });

  it("an airport that is not on the map dims everything", () => {
    const s = selectionStates(data, { kind: "airport", iata: "ZZZ" });
    expect([...s.routes.values()].every((v) => v.dim)).toBe(true);
  });

  it("keeps the numbers the layers use: 30 % opacity, +1.5 px", () => {
    expect(DIM_OPACITY).toBe(0.3);
    expect(SELECTED_EXTRA_PX).toBe(1.5);
  });
});

describe("hit-testing", () => {
  it("measures the distance to a polyline", () => {
    const line = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ];
    expect(distanceToLine({ x: 50, y: 10 }, line)).toBe(10);
    expect(distanceToLine({ x: 110, y: 0 }, line)).toBe(10);
    expect(distanceToLine({ x: 0, y: 0 }, [])).toBe(Number.POSITIVE_INFINITY);
  });

  const cands = {
    apts: [
      { iata: "AMS", x: 100, y: 100 },
      { iata: "LHR", x: 90, y: 100 },
    ],
    routes: [
      {
        rk: "AMS-LHR",
        pts: [
          { x: 100, y: 100 },
          { x: 200, y: 100 },
        ],
      },
      {
        rk: "AMS-LAX",
        pts: [
          { x: 100, y: 120 },
          { x: 200, y: 120 },
        ],
      },
    ],
  };

  it("an airport within the padded box wins over a route", () => {
    expect(pickTarget({ x: 110, y: 100 }, cands)).toEqual({ kind: "airport", iata: "AMS" });
    expect(pickTarget({ x: 92, y: 98 }, cands)).toEqual({ kind: "airport", iata: "LHR" });
  });

  it("targets are 44 px: a tap 21 px from a dot still picks it", () => {
    expect(pickTarget({ x: 100, y: 120 }, cands)).toEqual({ kind: "airport", iata: "AMS" });
    expect(pickTarget({ x: 100, y: 121 }, cands)).toEqual({ kind: "airport", iata: "AMS" });
    expect(pickTarget({ x: 100, y: 125 }, { ...cands, apts: [] })).toEqual({
      kind: "route",
      key: "AMS-LAX",
    });
  });

  it("picks the nearest route when no airport is in reach", () => {
    expect(pickTarget({ x: 160, y: 104 }, cands)).toEqual({ kind: "route", key: "AMS-LHR" });
    expect(pickTarget({ x: 160, y: 117 }, cands)).toEqual({ kind: "route", key: "AMS-LAX" });
  });

  it("empty map deselects", () => {
    expect(pickTarget({ x: 400, y: 400 }, cands)).toBeNull();
    expect(pickTarget({ x: 160, y: 160 }, cands)).toBeNull();
  });
});

describe("layer specs", () => {
  it("promotes nothing itself but reads feature-state for width, opacity and the ring", () => {
    const { routes, top } = passportLayerSpecs(palette);
    const json = JSON.stringify([routes, top]);
    expect(json).toContain("feature-state");
    expect(routes[0]?.paint["line-color"]).toBe("#007aff");
    expect(routes[0]?.layout.visibility).toBe("none");
    expect(top.map((l) => l.id).sort()).toEqual(
      [...PP_LAYER_IDS].filter((id) => ![PP.route, PP.strand].includes(id as never)).sort(),
    );
  });

  it("paints absent selection state the same as explicit false", () => {
    const { routes } = passportLayerSpecs(palette);
    const lineWidth = routes[0]?.paint["line-width"] as unknown[];
    const selectedExpr = lineWidth[1] as unknown[];
    expect(selectedExpr).toEqual(["boolean", ["feature-state", "sel"], false]);
    const paintWidth = (featureState: { sel?: boolean }, base = 2) => {
      const selected = featureState.sel ?? (selectedExpr[2] as boolean);
      return selected ? base + SELECTED_EXTRA_PX : base;
    };
    expect(paintWidth({})).toBe(paintWidth({ sel: false }));
  });

  it("draws the home dot in the accent colour with a map-coloured ring", () => {
    const home = passportLayerSpecs(palette).top.find((l) => l.id === PP.home);
    expect(home?.paint).toMatchObject({
      "circle-color": "#007aff",
      "circle-stroke-color": "#fafafa",
    });
  });

  it("sorts labels so busier airports win", () => {
    const label = passportLayerSpecs(palette).top.find((l) => l.id === PP.label);
    expect((label?.layout as Record<string, unknown> | undefined)?.["symbol-sort-key"]).toEqual([
      "get",
      "sort",
    ]);
  });
});

describe("weight by count", () => {
  it("1 flight is thin and faint, 2 to 4 medium, 5 or more full", () => {
    expect(routeLook(1)).toEqual({ w: 1.25, op: 0.45 });
    expect(routeLook(2)).toEqual({ w: 2, op: 0.75 });
    expect(routeLook(4)).toEqual({ w: 2, op: 0.75 });
    expect(routeLook(5)).toEqual({ w: 3, op: 1 });
    expect(routeLook(40)).toEqual({ w: 3, op: 1 });
  });

  it("draws each route's great circle at its tier, not at the page's width", () => {
    const ll = { AMS, LHR, LAX };
    const d = buildPassportData(
      passportSceneOf(
        [
          route("AMS", "LHR", ll, { count: 1, widthPx: 3 }),
          route("AMS", "LAX", ll, { count: 3, widthPx: 1.3 }),
          route("LAX", "LHR", ll, { count: 9, widthPx: 1.3 }),
        ],
        [apt("AMS", AMS), apt("LHR", LHR), apt("LAX", LAX)],
        "AMS",
      ),
    );
    expect(d.lines.features.map((f) => [f.properties.id, f.properties.w, f.properties.op])).toEqual(
      [
        ["AMS-LHR", 1.25, 0.45],
        ["AMS-LAX", 2, 0.75],
        ["LAX-LHR", 3, 1],
      ],
    );
  });
});

describe("airport dots and codes", () => {
  const ll = { AMS, LHR, LAX };
  const scene = () =>
    passportSceneOf(
      [route("AMS", "LHR", ll), route("AMS", "LAX", ll)],
      [apt("AMS", AMS, 1), apt("LHR", LHR, 5), apt("LAX", LAX, 2)],
      "AMS",
    );

  it("dot radius by visits: 10+ is 5 px, 3 to 9 is 4 px, 1 to 2 is 3 px", () => {
    expect([1, 2, 3, 9, 10, 99].map(dotRadius)).toEqual([3, 3, 4, 4, 5, 5]);
  });

  it("codes always show for home and for 3+ visits; the others wait for zoom 4", () => {
    expect(labelAlways(1, true)).toBe(true);
    expect(labelAlways(2, false)).toBe(false);
    expect(labelAlways(3, false)).toBe(true);
    const d = buildPassportData(scene());
    const by = Object.fromEntries(d.apts.features.map((f) => [f.properties.iata, f.properties]));
    expect(by.AMS).toMatchObject({ r: 6, top: true }); // home, even with one visit
    expect(by.LHR).toMatchObject({ r: 4, top: true });
    expect(by.LAX).toMatchObject({ r: 3, top: false });
  });

  it("the selection's airports always get a code, home included, drawn by the top layer", () => {
    const d = buildPassportData(scene());
    const codes = (sel: Parameters<typeof selectionCodes>[1]) =>
      selectionCodes(d, sel)
        .features.map((f) => f.properties.iata)
        .sort();
    expect(codes(null)).toEqual([]);
    expect(codes({ kind: "route", key: "AMS-LAX" })).toEqual(["AMS", "LAX"]);
    expect(codes({ kind: "airport", iata: "LAX" })).toEqual(["AMS", "LAX"]);
    expect(codes({ kind: "airport", iata: "AMS" })).toEqual(["AMS", "LAX", "LHR"]);
    expect(codes({ kind: "route", key: "AMS-LHR" })).toEqual(["AMS", "LHR"]);
    // The layer is last (placed first), overlaps freely, has no zoom limit.
    const { top } = passportLayerSpecs(palette);
    const sel = top[top.length - 1] as unknown as {
      id: string;
      minzoom?: number;
      maxzoom?: number;
      layout: Record<string, unknown>;
    };
    expect(sel.id).toBe(PP.selLabel);
    expect(sel.layout["text-allow-overlap"]).toBe(true);
    expect(sel.minzoom).toBeUndefined();
    expect(sel.maxzoom).toBeUndefined();
    // The ordinary codes hide where the selection draws its own, so none prints twice.
    for (const id of [PP.label, PP.labelRest]) {
      const l = top.find((x) => x.id === id) as unknown as { paint: Record<string, unknown> };
      expect(JSON.stringify(l.paint["text-opacity"])).toContain('["feature-state","code"]');
    }
  });

  it("has the code layers: top ones from zoom 0, the others from zoom 4, in both sets", () => {
    const { top } = passportLayerSpecs(palette);
    const by = (id: string) => top.find((l) => l.id === id) as unknown as Record<string, unknown>;
    for (const [topId, restId] of [
      [PP.cTop, PP.cRest],
      [PP.label, PP.labelRest],
    ] as const) {
      expect(by(topId).minzoom).toBeUndefined();
      expect(by(restId).minzoom).toBe(4);
      expect(JSON.stringify(by(topId).filter)).toContain('["get","top"]');
      expect(JSON.stringify(by(restId).filter)).toContain('["!",["get","top"]]');
    }
    // The dot's radius is the feature's own, and home stays 6.
    expect(by(PP.apt).paint).toMatchObject({ "circle-radius": ["get", "r"] });
    expect(by(PP.cHome).paint).toMatchObject({ "circle-radius": 6 });
  });
});

describe("strands", () => {
  const spec = (id: string) =>
    [...passportLayerSpecs(palette).routes].find((l) => l.id === id) as unknown as {
      filter: unknown;
      paint: Record<string, unknown>;
    };

  it("the great circle layer hides when its strands show; the strand layer is off at rest", () => {
    const gc = spec(PP.route);
    const strand = spec(PP.strand);
    expect(gc.filter).toEqual(["==", ["get", "kind"], "gc"]);
    expect(strand.filter).toEqual(["==", ["get", "kind"], "strand"]);
    const hideWhen = JSON.stringify(gc.paint["line-opacity"]);
    expect(hideWhen).toContain('["feature-state","strands"]');
    expect(hideWhen).toContain('["==",["get","hs"],1]');
    // Strands: opacity is the feature's (0.9) only with the `strands` state, else 0.
    expect(strand.paint["line-opacity"]).toEqual([
      "case",
      ["boolean", ["feature-state", "strands"], false],
      ["get", "op"],
      0,
    ]);
  });

  it("both layers use feature-state, never a filter on the selection", () => {
    expect(JSON.stringify([spec(PP.route).filter, spec(PP.strand).filter])).not.toContain(
      "feature-state",
    );
  });

  it("hit-testing ignores strands of routes that are not selected, and a hidden great circle", () => {
    const shown = new Set(["AMS-LHR"]);
    const strand = { rk: "AMS-LHR", kind: "strand", hs: 1 };
    expect(lineHittable(strand, shown)).toBe(true);
    expect(lineHittable({ ...strand, rk: "AMS-LAX" }, shown)).toBe(false);
    expect(lineHittable({ rk: "AMS-LHR", kind: "gc", hs: 1 }, shown)).toBe(false);
    expect(lineHittable({ rk: "AMS-LHR", kind: "gc", hs: 0 }, shown)).toBe(true);
    expect(lineHittable({ rk: "AMS-LAX", kind: "gc", hs: 1 }, shown)).toBe(true);
    expect(lineHittable({ kind: "gc" }, shown)).toBe(false);
  });
});

describe("cluster bubbles", () => {
  const find = (id: string) =>
    passportLayerSpecs(palette).top.find((l) => l.id === id) as unknown as {
      filter: unknown;
      layout: Record<string, unknown>;
      paint: Record<string, unknown>;
      source: string;
    };

  it("the radius steps by count: under 6 is 10, 6 to 14 is 13, 15 or more is 16", () => {
    expect([2, 5, 6, 14, 15, 40].map(bubbleRadius)).toEqual([10, 10, 13, 13, 16, 16]);
    expect(find(PP.bubble).paint["circle-radius"]).toEqual([
      "step",
      ["get", "point_count"],
      10,
      6,
      13,
      15,
      16,
    ]);
  });

  it("is a route-coloured circle with a halo stroke, strong when it holds home", () => {
    const b = find(PP.bubble);
    expect(b.source).toBe(PP.clusterSource);
    expect(b.filter).toEqual(["has", "point_count"]);
    expect(b.paint).toMatchObject({
      "circle-color": "#007aff",
      "circle-stroke-width": 2,
      "circle-stroke-color": ["case", ["get", "home"], "#111", "#fafafa"],
    });
  });

  it("puts the count on it in white semibold 12", () => {
    const n = find(PP.bubbleN);
    expect(n.layout).toMatchObject({ "text-size": 12, "text-allow-overlap": true });
    expect(JSON.stringify(n.layout["text-font"])).toContain("Semibold");
    expect(n.paint["text-color"]).toBe("#ffffff");
  });

  it("draws dots and codes only for single airports", () => {
    for (const id of [PP.cApt, PP.cHome, PP.cTop, PP.cRest, PP.cHit]) {
      expect(JSON.stringify(find(id).filter)).toContain('["!",["has","point_count"]]');
      expect(find(id).source).toBe(PP.clusterSource);
    }
  });

  it("reserves room round each bubble so a code never lands on one", () => {
    const hit = find(PP.bubbleHit);
    expect(hit.filter).toEqual(["has", "point_count"]);
    expect(hit.layout["icon-allow-overlap"]).toBe(true);
  });

  it("shows bubbles at rest and plain dots while something is selected", () => {
    const rest = passportLayerVisibility(true, false);
    const picked = passportLayerVisibility(true, true);
    for (const id of PP_CLUSTER_LAYER_IDS) {
      expect(rest[id]).toBe("visible");
      expect(picked[id]).toBe("none");
    }
    for (const id of PP_PLAIN_LAYER_IDS) {
      expect(rest[id]).toBe("none");
      expect(picked[id]).toBe("visible");
    }
    for (const id of [PP.route, PP.strand, PP.selLabel]) {
      expect(rest[id]).toBe("visible");
      expect(picked[id]).toBe("visible");
    }
    expect(Object.values(passportLayerVisibility(false, true)).every((v) => v === "none")).toBe(
      true,
    );
    expect(Object.keys(rest).sort()).toEqual([...PP_LAYER_IDS].sort());
  });

  it("a theme change covers every colour of every layer, bubbles included", () => {
    const dark = { ...palette, route: "#0a84ff", halo: "#0b0d10", labelStrong: "#f2f2f7" };
    const have = new Map(
      passportPaintOps(dark).map(([id, prop, value]) => [`${id}/${prop}`, value]),
    );
    const a = passportLayerSpecs(palette);
    const b = passportLayerSpecs(dark);
    const before = [...a.routes, ...a.top] as unknown as { id: string; paint: object }[];
    const after = [...b.routes, ...b.top] as unknown as { id: string; paint: object }[];
    for (const [i, layer] of before.entries()) {
      const next = (after[i] as { paint: Record<string, unknown> }).paint;
      for (const [prop, value] of Object.entries(layer.paint)) {
        if (JSON.stringify(value) === JSON.stringify(next[prop])) continue;
        expect(have.get(`${layer.id}/${prop}`), `${layer.id}/${prop}`).toEqual(next[prop]);
      }
    }
    expect(have.has(`${PP.bubble}/circle-color`)).toBe(true);
  });
});

describe("bubble taps", () => {
  const bubble = (over: Partial<BubbleCandidate> = {}): BubbleCandidate => ({
    id: 7,
    x: 100,
    y: 100,
    r: 13,
    coord: [10, 50],
    ...over,
  });

  it("a tap on a bubble picks it", () => {
    const t = pickTap({ x: 105, y: 100 }, { apts: [], routes: [], bubbles: [bubble()] });
    expect(t).toEqual({ kind: "cluster", bubble: bubble() });
  });

  it("a small bubble is still a 44 px target: 20 px away counts, 30 px does not", () => {
    const small = bubble({ r: 10 });
    expect(pickTap({ x: 120, y: 100 }, { apts: [], routes: [], bubbles: [small] })?.kind).toBe(
      "cluster",
    );
    expect(pickTap({ x: 130, y: 100 }, { apts: [], routes: [], bubbles: [small] })).toBeNull();
  });

  it("a tap inside a bubble beats a dot beside it; a dot under the tap beats a bubble beside it", () => {
    const beside = [{ iata: "LHR", x: 112, y: 100 }];
    expect(
      pickTap({ x: 100, y: 100 }, { apts: beside, routes: [], bubbles: [bubble()] })?.kind,
    ).toBe("cluster");
    const under = [{ iata: "LHR", x: 140, y: 100 }];
    const near = bubble({ x: 120, r: 10 });
    expect(pickTap({ x: 140, y: 100 }, { apts: under, routes: [], bubbles: [near] })).toEqual({
      kind: "airport",
      iata: "LHR",
    });
  });

  it("without bubbles it picks exactly as pickTarget does", () => {
    const c = {
      apts: [{ iata: "LHR", x: 10, y: 10 }],
      routes: [
        {
          rk: "AMS-LHR",
          pts: [
            { x: 0, y: 50 },
            { x: 100, y: 50 },
          ],
        },
      ],
    };
    for (const tap of [
      { x: 12, y: 12 },
      { x: 50, y: 55 },
      { x: 300, y: 300 },
    ]) {
      expect(pickTap(tap, c)).toEqual(pickTarget(tap, c));
    }
  });
});
