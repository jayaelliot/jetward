import { describe, expect, it } from "vitest";
import { ALL_DETAIL_ON, DETAIL_KINDS } from "../src/map/airport-detail.ts";
import {
  AIRPORT_LAYER,
  aerowaySourceId,
  airportDetailVisibilityOps,
  airportLayerSpecs,
  airportPaintOps,
  airportTagCollection,
  BADGE_IMAGE,
  DETAIL_KIND_LAYERS,
  detailInViewAt,
  distanceM,
  GATE_CLUSTER,
  GATE_CLUSTER_TEXT,
  GATE_MAX_DISTANCE_M,
  GATE_SOURCE,
  gateCollection,
  gateHighlightCollection,
  gateLayerFilter,
  gateRangeKey,
  gateTargets,
  insetAlong,
  NAVAID_IMAGE,
  NAVAID_SOURCE,
  navaidCollection,
  navaidKind,
  nearestGate,
  normaliseGate,
  RUNWAY_SOURCE,
  runwayEndCollection,
  THRESHOLD_INSET_M,
  uprightRotation,
  ZOOM,
} from "../src/map/airport-layers.ts";
import type { MapPalette } from "../src/map/basemap-style.ts";
import { flight } from "./fixture.ts";

const PALETTE: MapPalette = {
  sea: "#e2e6eb",
  land: "#fafafa",
  line: "#cbd0d6",
  grid: "#eee",
  label: "#636366",
  labelStrong: "#1c1c1e",
  halo: "#fafafa",
  route: "#007aff",
  routeTodo: "#76767a",
  aptFill: "#ffffff",
  aptRing: "#1c1c1e",
};

describe("insetAlong", () => {
  it("moves the asked distance along the heading", () => {
    for (const hdg of [0, 45, 90, 183, 270, 359]) {
      const [lon, lat] = insetAlong(52.3, 4.7, hdg, THRESHOLD_INSET_M);
      expect(distanceM(52.3, 4.7, lat, lon)).toBeCloseTo(THRESHOLD_INSET_M, 0);
    }
  });

  it("goes north at 0, east at 90 and south at 180", () => {
    const n = insetAlong(52.3, 4.7, 0, 100);
    expect(n[1]).toBeGreaterThan(52.3);
    expect(n[0]).toBeCloseTo(4.7, 6);
    const e = insetAlong(52.3, 4.7, 90, 100);
    expect(e[0]).toBeGreaterThan(4.7);
    expect(e[1]).toBeCloseTo(52.3, 6);
    expect(insetAlong(52.3, 4.7, 180, 100)[1]).toBeLessThan(52.3);
  });
});

describe("uprightRotation", () => {
  it("keeps a runway label within a quarter turn of upright on the north-up map", () => {
    expect(uprightRotation(0)).toBe(0);
    expect(uprightRotation(45)).toBe(45);
    expect(uprightRotation(90)).toBe(90);
    expect(uprightRotation(183)).toBe(3);
    expect(uprightRotation(240)).toBe(60);
    expect(uprightRotation(270)).toBe(90);
    expect(uprightRotation(300)).toBe(-60);
    expect(uprightRotation(360)).toBe(0);
    expect(uprightRotation(-30)).toBe(-30);
  });

  it("gives both ends of a runway the same rotation", () => {
    for (const h of [3, 57, 90, 124, 179]) {
      expect(uprightRotation(h)).toBe(uprightRotation(h + 180));
    }
  });
});

describe("runwayEndCollection", () => {
  const data = {
    AMS: [
      ["18R", 52.3627, 4.71193, 183, "36L", 52.3286, 4.70884, 3, 3800],
      ["05", 52.0, 4.0, 50, "23", 52.001, 4.001, 230, 120],
    ],
  } as Parameters<typeof runwayEndCollection>[0];

  it("makes one point per end, inside its threshold, rotated to its heading", () => {
    const fc = runwayEndCollection(data);
    expect(fc.features).toHaveLength(2);
    const [a, b] = fc.features;
    expect(a?.properties).toEqual({ ident: "18R", hdg: 183, rot: 3 });
    expect(b?.properties).toEqual({ ident: "36L", hdg: 3, rot: 3 });
    // 18R heads south: its label is south of the threshold coordinates, 36L's is north of its own.
    expect(a?.geometry.coordinates[1]).toBeLessThan(52.3627);
    expect(b?.geometry.coordinates[1]).toBeGreaterThan(52.3286);
  });

  it("leaves a runway too short for a number unlabelled", () => {
    const idents = runwayEndCollection(data).features.map((f) => f.properties.ident);
    expect(idents).not.toContain("05");
  });
});

describe("navaid builders", () => {
  it("tells VORs, the NDB family and military TACANs apart", () => {
    expect(navaidKind("VOR")).toBe("vor");
    expect(navaidKind("VOR-DME")).toBe("vor");
    expect(navaidKind("VORTAC")).toBe("vor");
    expect(navaidKind("TACAN")).toBe("tacan");
    expect(navaidKind("NDB")).toBe("ndb");
    expect(navaidKind("NDB-DME")).toBe("ndb");
  });

  it("maps rows to lon/lat points with ident and kind", () => {
    const fc = navaidCollection([["SPL", "VOR-DME", 52.3321, 4.7499]]);
    expect(fc.features[0]).toEqual({
      type: "Feature",
      properties: { ident: "SPL", kind: "vor" },
      geometry: { type: "Point", coordinates: [4.7499, 52.3321] },
    });
  });
});

describe("normaliseGate", () => {
  it("makes one spelling of a gate", () => {
    for (const s of ["B32", "b32", "B 32", "B-32", "B 032", " b-0032 "]) {
      expect(normaliseGate(s)).toBe("B32");
    }
  });

  it("drops leading zeros per run of digits and keeps a lone zero", () => {
    expect(normaliseGate("A05B07")).toBe("A5B7");
    expect(normaliseGate("0")).toBe("0");
    expect(normaliseGate("00")).toBe("0");
    expect(normaliseGate("D10")).toBe("D10");
  });
});

describe("nearestGate", () => {
  const AMS = { lat: 52.3086, lon: 4.7639 };
  const near = { ref: "B32", lat: 52.3105, lon: 4.7405 };
  const nearer = { ref: "B 032", lat: 52.3095, lon: 4.7612 };
  const farAway = { ref: "B32", lat: 51.47, lon: -0.4543 };
  const other = { ref: "B33", lat: 52.3086, lon: 4.7639 };

  it("picks the matching gate nearest the airport", () => {
    expect(nearestGate([near, farAway, nearer, other], "b-32", AMS)).toBe(nearer);
  });

  it("ignores a same-named gate at another airport (over 3 km)", () => {
    expect(distanceM(AMS.lat, AMS.lon, farAway.lat, farAway.lon)).toBeGreaterThan(
      GATE_MAX_DISTANCE_M,
    );
    expect(nearestGate([farAway], "B32", AMS)).toBeNull();
  });

  it("returns null for no gate, an empty name or no match, never a guess", () => {
    expect(nearestGate([near], null, AMS)).toBeNull();
    expect(nearestGate([near], "  ", AMS)).toBeNull();
    expect(nearestGate([near], "C1", AMS)).toBeNull();
    expect(nearestGate([], "B32", AMS)).toBeNull();
  });
});

describe("gateTargets", () => {
  const withGates = (dep: string | null, arr: string | null) => {
    const f = flight();
    f.state.depGate = dep;
    f.state.arrGate = arr;
    return f;
  };

  it("takes the departure and arrival gate of the flight", () => {
    const t = gateTargets(withGates("B32", "A 5"));
    expect(t.map((x) => [x.iata, x.gate])).toEqual([
      ["AMS", "B32"],
      ["LHR", "A 5"],
    ]);
  });

  it("skips empty gates and a diverted flight's arrival gate", () => {
    expect(gateTargets(withGates(null, "  "))).toEqual([]);
    const diverted = withGates("B32", "A5");
    diverted.state.status = "diverted";
    diverted.divertedTo = "MAN";
    expect(gateTargets(diverted).map((x) => x.iata)).toEqual(["AMS"]);
  });
});

describe("layers and collections", () => {
  it("builds a one-feature highlight source, or none", () => {
    expect(gateHighlightCollection([]).features).toEqual([]);
    expect(gateHighlightCollection([{ ref: "B32", lat: 52.3, lon: 4.7 }]).features[0]).toEqual({
      type: "Feature",
      properties: { ref: "B32" },
      geometry: { type: "Point", coordinates: [4.7, 52.3] },
    });
  });

  it("finds the vector source that carries aeroway", () => {
    expect(
      aerowaySourceId([
        { source: "ne2_shaded" },
        { source: "openmaptiles", "source-layer": "aeroway" },
      ]),
    ).toBe("openmaptiles");
    expect(aerowaySourceId([{ source: "x", "source-layer": "water" }])).toBeNull();
  });

  it("draws gates from our clustered source: a range badge for a group, a name for a single gate", () => {
    const { under } = airportLayerSpecs(PALETTE) as {
      under: {
        id: string;
        source: string;
        minzoom: number;
        filter: unknown;
        layout: Record<string, unknown>;
      }[];
    };
    const cluster = under.find((l) => l.id === AIRPORT_LAYER.gateCluster);
    const gate = under.find((l) => l.id === AIRPORT_LAYER.gate);
    expect(cluster?.source).toBe(GATE_SOURCE);
    expect(cluster?.minzoom).toBe(ZOOM.gateCluster);
    expect(cluster?.filter).toEqual(["has", "point_count"]);
    expect(cluster?.layout["text-field"]).toEqual(GATE_CLUSTER_TEXT);
    // The biggest group wins a collision.
    expect(cluster?.layout["symbol-sort-key"]).toEqual(["-", ["get", "point_count"]]);
    expect(gate?.source).toBe(GATE_SOURCE);
    expect(gate?.minzoom).toBe(ZOOM.gate);
    expect(gate?.filter).toEqual(["!", ["has", "point_count"]]);
    expect(ZOOM.gateLoad).toBeLessThanOrEqual(ZOOM.gateCluster);
    expect(ZOOM.gateCluster).toBeLessThan(ZOOM.gate);
    expect(GATE_CLUSTER.clusterMaxZoom).toBeGreaterThanOrEqual(ZOOM.gate);
  });

  it("sorts gates the way people count them and labels a range without Gate/Bay", () => {
    const sorted = ["B10", "B9", "A40", "Gate 8", "B 2"].map(gateRangeKey).sort();
    expect(sorted.map((k) => k.split("|")[1])).toEqual(["8", "A40", "B 2", "B9", "B10"]);
  });

  it("turns a gate file's rows into points named by ref", () => {
    const fc = gateCollection([["B32", 52.3, 4.76]]);
    expect(fc.features).toHaveLength(1);
    expect(fc.features[0]?.properties).toEqual({ ref: "B32", range: "B000032|B32" });
    expect(fc.features[0]?.geometry.coordinates).toEqual([4.76, 52.3]);
  });

  it("draws runway numbers along the runway, turned upright in the data, from zoom 10.5", () => {
    const { under } = airportLayerSpecs(PALETTE);
    const rw = under.find((l) => (l as { id: string }).id === AIRPORT_LAYER.runway) as {
      source: string;
      minzoom: number;
      layout: Record<string, unknown>;
    };
    expect(rw.source).toBe(RUNWAY_SOURCE);
    expect(rw.minzoom).toBe(10.5);
    expect(ZOOM.runwayLoad).toBeLessThan(ZOOM.runway);
    expect(rw.layout["text-rotate"]).toEqual(["get", "rot"]);
    expect(rw.layout["text-rotation-alignment"]).toBe("map");
    expect(rw.layout["text-allow-overlap"]).toBe(false);
  });

  it("draws VORs from z8 and the minor beacons from z10, glyph and ident as one symbol", () => {
    const { under } = airportLayerSpecs(PALETTE) as {
      under: {
        id: string;
        type: string;
        source: string;
        minzoom: number;
        layout: Record<string, unknown>;
      }[];
    };
    const vor = under.find((l) => l.id === AIRPORT_LAYER.vor);
    const ndb = under.find((l) => l.id === AIRPORT_LAYER.ndb);
    expect(vor?.source).toBe(NAVAID_SOURCE);
    expect(vor?.minzoom).toBe(8);
    expect(ndb?.minzoom).toBe(10);
    expect(ZOOM.navaidLoad).toBe(ZOOM.vor);
    for (const l of [vor, ndb]) {
      expect(l?.type).toBe("symbol");
      expect(l?.layout["text-optional"]).toBe(false);
      expect(l?.layout["icon-optional"]).toBe(false);
    }
    expect(vor?.layout["icon-image"]).toBe(NAVAID_IMAGE.vor);
    // No layer draws a bare circle any more: those read as airport dots.
    expect(under.some((l) => l.type === "circle")).toBe(false);
  });

  it("starts the gate marker at the lookup zoom, not over the airport dot at low zoom", () => {
    const { highlight } = airportLayerSpecs(PALETTE) as {
      highlight: { minzoom?: number }[];
    };
    for (const l of highlight) expect(l.minzoom).toBe(ZOOM.gateLookup);
  });

  it("recolours every layer it adds on a theme change", () => {
    const { under, highlight } = airportLayerSpecs(PALETTE) as {
      under: { id: string }[];
      highlight: { id: string }[];
    };
    const ids = new Set(airportPaintOps(PALETTE).map(([id]) => id));
    // Runway and gate numbers sit on a yellow badge with dark text in both themes.
    const fixed = new Set<string>([
      AIRPORT_LAYER.runway,
      AIRPORT_LAYER.gate,
      AIRPORT_LAYER.gateCluster,
    ]);
    for (const l of [...under, ...highlight]) expect(ids.has(l.id) || fixed.has(l.id)).toBe(true);
    for (const id of fixed) expect(ids.has(id)).toBe(false);
  });

  it("puts a yellow badge behind runway and gate numbers and a tag behind airport codes", () => {
    const { under } = airportLayerSpecs(PALETTE) as {
      under: { id: string; layout?: Record<string, unknown>; minzoom?: number }[];
    };
    const byId = (id: string) => under.find((l) => l.id === id);
    for (const id of [AIRPORT_LAYER.runway, AIRPORT_LAYER.gate, AIRPORT_LAYER.gateCluster]) {
      expect(byId(id)?.layout?.["icon-image"]).toBe(BADGE_IMAGE.yellow);
      expect(byId(id)?.layout?.["icon-text-fit"]).toBe("both");
    }
    expect(byId(AIRPORT_LAYER.runway)?.layout?.["icon-rotate"]).toEqual(["get", "rot"]);
    expect(byId(AIRPORT_LAYER.tag)?.layout?.["icon-image"]).toBe(BADGE_IMAGE.tag);
    expect(byId(AIRPORT_LAYER.tag)?.minzoom).toBe(ZOOM.airportTag);
  });

  it("builds one tag point per airport with a code", () => {
    const fc = airportTagCollection([
      { iata: "AMS", lat: 52.3, lon: 4.76 },
      { iata: "", lat: 1, lon: 2 },
      { iata: "XXX", lat: Number.NaN, lon: 2 },
    ]);
    expect(fc.features).toHaveLength(1);
    expect(fc.features[0]?.geometry.coordinates).toEqual([4.76, 52.3]);
  });
});

describe("airport detail switch", () => {
  const off = Object.fromEntries(DETAIL_KINDS.map((k) => [k, false])) as typeof ALL_DETAIL_ON;
  const vis = (prefs: typeof ALL_DETAIL_ON) =>
    Object.fromEntries(airportDetailVisibilityOps(prefs).map(([id, , v]) => [id, v]));

  it("drives every layer, and only the layer of the kind that changed", () => {
    const all = vis(ALL_DETAIL_ON);
    expect(Object.keys(all).sort()).toEqual(
      [
        AIRPORT_LAYER.runway,
        AIRPORT_LAYER.vor,
        AIRPORT_LAYER.ndb,
        AIRPORT_LAYER.tag,
        AIRPORT_LAYER.gateCluster,
        AIRPORT_LAYER.gate,
        AIRPORT_LAYER.gateHlRing,
        AIRPORT_LAYER.gateHlLabel,
      ].sort(),
    );
    expect(Object.values(all).every((v) => v === "visible")).toBe(true);
    expect(Object.values(vis(off)).every((v) => v === "none")).toBe(true);
    const noTags = vis({ ...ALL_DETAIL_ON, tags: false });
    expect(noTags[AIRPORT_LAYER.tag]).toBe("none");
    expect(Object.entries(noTags).filter(([, v]) => v === "none")).toHaveLength(1);
  });

  it("hides the flight's own gate only with its own switch", () => {
    const noGateNames = vis({ ...ALL_DETAIL_ON, gates: false });
    expect(noGateNames[AIRPORT_LAYER.gate]).toBe("none");
    expect(noGateNames[AIRPORT_LAYER.gateCluster]).toBe("none");
    expect(noGateNames[AIRPORT_LAYER.gateHlRing]).toBe("visible");
    const onlyOwn = vis({ ...off, ownGate: true });
    expect(onlyOwn[AIRPORT_LAYER.gateHlRing]).toBe("visible");
    expect(onlyOwn[AIRPORT_LAYER.gateHlLabel]).toBe("visible");
    expect(onlyOwn[AIRPORT_LAYER.gate]).toBe("none");
    expect(onlyOwn[AIRPORT_LAYER.gateCluster]).toBe("none");
  });

  it("covers every layer it adds under the routes", () => {
    const { under } = airportLayerSpecs(PALETTE) as { under: { id: string }[] };
    expect(under.map((layer) => layer.id)).toEqual([
      AIRPORT_LAYER.runway,
      AIRPORT_LAYER.vor,
      AIRPORT_LAYER.ndb,
      AIRPORT_LAYER.tag,
      AIRPORT_LAYER.gateCluster,
      AIRPORT_LAYER.gate,
    ]);
    const detail = [
      ...DETAIL_KIND_LAYERS.tags,
      ...DETAIL_KIND_LAYERS.runways,
      ...DETAIL_KIND_LAYERS.vor,
      ...DETAIL_KIND_LAYERS.ndb,
      ...DETAIL_KIND_LAYERS.gates,
    ];
    expect(under.map((l) => l.id).sort()).toEqual(detail.sort());
  });

  it("is offered from the first zoom where any detail draws", () => {
    expect(detailInViewAt(ZOOM.vor - 0.01)).toBe(false);
    expect(detailInViewAt(ZOOM.vor)).toBe(true);
    expect(detailInViewAt(16)).toBe(true);
  });
});

describe("gateLayerFilter", () => {
  it("is every gate outside a group when nothing is highlighted", () => {
    expect(gateLayerFilter([])).toEqual(["!", ["has", "point_count"]]);
  });

  it("leaves the highlighted gates out of the small labels", () => {
    expect(gateLayerFilter(["F7"])).toEqual([
      "all",
      ["!", ["has", "point_count"]],
      ["!", ["in", ["get", "ref"], ["literal", ["F7"]]]],
    ]);
  });
});
