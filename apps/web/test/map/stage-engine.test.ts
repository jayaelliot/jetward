import type { FlightView } from "@jetward/core";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AIRPORT_LAYER,
  AIRPORT_TAG_SOURCE,
  GATE_HL_SOURCE,
  GATE_SOURCE,
  gateFilterFor,
  NAVAID_SOURCE,
  RUNWAY_SOURCE,
} from "../../src/map/airport-layers.ts";
import { globeView } from "../../src/map/camera.ts";
import { getMapStyle, setMapStyle, setSatelliteAllowed } from "../../src/map/map-style-pref.ts";
import { VISA, VISA_LAYER_IDS } from "../../src/map/visa-layers.ts";
import { flight } from "../fixture.ts";

/*
 * Characterisation of the stage engine's airport-data loading and gate lookup. The real
 * `startStage` runs against a fake MapLibre map and fake collaborators (reference files, stage
 * store, detail switches), so the same file passes before and after the engine is split into
 * airport-data.ts and gate-lookup.ts. Style fetching and camera wiring are not covered here.
 */

type Handler = (e?: unknown) => void;
type Constrain = (
  lngLat: { lng: number; lat: number },
  zoom: number,
) => { center: { lng: number; lat: number }; zoom: number };
interface FakeSource {
  setData: ReturnType<typeof vi.fn>;
}

const h = vi.hoisted(() => {
  const prefs = {
    tags: true,
    runways: true,
    vor: true,
    ndb: true,
    gates: true,
    ownGate: true,
  };
  return {
    prefs,
    inView: [] as boolean[],
    detailSubs: [] as (() => void)[],
    stageSubs: [] as (() => void)[],
    airportsFull: false,
    stage: {
      scene: { mode: "home", flights: [], focus: "all" } as unknown,
      frame: null as unknown,
      visible: true,
      refit: 0,
      status: { offline: false, unavailable: false },
      replay: null,
      passportSel: null,
      visaSel: null as string | null,
    },
    dark: { on: false },
    loadNavaids: vi.fn(),
    loadRunways: vi.fn(),
    loadGates: vi.fn(),
    loadAirports: vi.fn(),
    maps: [] as unknown[],
    container: new globalThis.Map<string, string>(),
    win: new globalThis.Map<string, () => void>(),
    themeSubs: [] as (() => void)[],
  };
});

vi.mock("maplibre-gl", () => {
  class LngLat {
    constructor(
      public lng: number,
      public lat: number,
    ) {}
  }
  class FakeMap {
    handlers = new globalThis.Map<string, Handler[]>();
    sources = new globalThis.Map<string, FakeSource>();
    layers = new globalThis.Set<string>();
    zoom = 2.5;
    style: { projection?: { type: string }; layers?: unknown[] } & Record<string, unknown>;
    /** What setProjection last got, if anything: a style's own projection counts until then. */
    projectionSet: { type: string } | null = null;
    renderWorldCopies: boolean | null = null;
    styles: unknown[] = [];
    queryResult: unknown[] = [];
    querySourceFeatures = vi.fn((_id: string, _opts: unknown) => this.queryResult);
    setFilter = vi.fn();
    constructor(public opts: { style: FakeMap["style"]; transformConstrain?: Constrain }) {
      this.style = opts.style;
      this.styles.push(opts.style);
      this.load();
      h.maps.push(this);
    }
    /** The style's own sources and layers are on the map once it is loaded. */
    private load() {
      const { sources = {}, layers = [] } = this.style as {
        sources?: Record<string, unknown>;
        layers?: { id: string }[];
      };
      for (const id of Object.keys(sources)) this.sources.set(id, { setData: vi.fn() });
      for (const l of layers) this.layers.add(l.id);
    }
    /** Like MapLibre: a new style drops every source and layer, then fires style.load. */
    setStyle(style: FakeMap["style"]) {
      this.style = style;
      this.styles.push(style);
      this.projectionSet = null;
      this.sources.clear();
      this.layers.clear();
      this.load();
    }
    getProjection() {
      return this.projectionSet ?? this.style.projection;
    }
    setProjection(p: { type: string }) {
      this.projectionSet = p;
    }
    setRenderWorldCopies(on: boolean) {
      this.renderWorldCopies = on;
    }
    getCenter() {
      return { lng: 0, lat: 0 };
    }
    project() {
      return { x: 0, y: 0 };
    }
    cameraForBounds() {
      return undefined;
    }
    easeTo = vi.fn();
    touchZoomRotate = { disableRotation: () => {} };
    keyboard = { disableRotation: () => {}, enableRotation: () => {} };
    touchPitch = {
      enabled: false,
      enable: () => {
        this.touchPitch.enabled = true;
      },
      disable: () => {
        this.touchPitch.enabled = false;
      },
    };
    dragRotate = { enable: () => {}, disable: () => {} };
    maxPitch = 0;
    pitch = 0;
    terrain: unknown = null;
    setMaxPitch(n: number) {
      this.maxPitch = n;
    }
    getPitch() {
      return this.pitch;
    }
    getBearing() {
      return 0;
    }
    setTerrain(t: unknown) {
      this.terrain = t;
    }
    on(type: string, fn: Handler) {
      const list = this.handlers.get(type) ?? [];
      list.push(fn);
      this.handlers.set(type, list);
    }
    once(type: string, fn: Handler) {
      const wrapped: Handler = (e) => {
        this.handlers.set(
          type,
          (this.handlers.get(type) ?? []).filter((x) => x !== wrapped),
        );
        fn(e);
      };
      this.on(type, wrapped);
    }
    fire(type: string, e?: unknown) {
      for (const fn of this.handlers.get(type) ?? []) fn(e);
    }
    getZoom() {
      return this.zoom;
    }
    getStyle() {
      return this.style;
    }
    getCanvas() {
      return { clientWidth: 400, clientHeight: 800 };
    }
    getContainer() {
      return { clientWidth: 400 };
    }
    getPadding() {
      return { top: 0, bottom: 0, left: 0, right: 0 };
    }
    getSource(id: string) {
      return this.sources.get(id);
    }
    addSource(id: string) {
      this.sources.set(id, { setData: vi.fn() });
    }
    getLayer(id: string) {
      return this.layers.has(id) ? { id } : undefined;
    }
    addLayer(spec: { id: string }) {
      this.layers.add(spec.id);
    }
    hasImage() {
      return true;
    }
    addImage() {}
    setPaintProperty(..._a: unknown[]) {}
    setLayoutProperty(..._a: unknown[]) {}
    removeFeatureState() {}
    setFeatureState() {}
    triggerRepaint() {}
    resize() {}
    jumpTo() {}
    fitBounds() {}
    remove() {}
  }
  return { LngLat, Map: FakeMap, setWorkerUrl: () => {} };
});
vi.mock("maplibre-gl/dist/maplibre-gl.css", () => ({}));
vi.mock("maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url", () => ({ default: "worker.js" }));
vi.mock("../../src/ref/airports.ts", () => ({
  airportsFull: () => h.airportsFull,
  allAirports: () => [
    { iata: "AMS", name: "A", city: "A", country: "NL", tz: "UTC", lat: 52.3, lon: 4.76 },
  ],
  loadAirports: (...a: unknown[]) => h.loadAirports(...a),
  airport: () => null,
}));
vi.mock("../../src/ref/navaids.ts", () => ({ loadNavaids: () => h.loadNavaids() }));
vi.mock("../../src/ref/runways.ts", () => ({ loadRunways: () => h.loadRunways() }));
vi.mock("../../src/ref/gates.ts", () => ({ loadGates: () => h.loadGates() }));
vi.mock("../../src/ui/layer.ts", () => ({ prefersReducedMotion: () => false }));
vi.mock("../../src/map/airport-detail.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/map/airport-detail.ts")>()),
  getDetailPrefs: () => h.prefs,
  setAirportDetailInView: (v: boolean) => void h.inView.push(v),
  subscribeAirportDetail: (fn: () => void) => {
    h.detailSubs.push(fn);
    return () => {};
  },
}));
vi.mock("../../src/map/stage.ts", () => ({
  getStage: () => h.stage,
  subscribeStage: (fn: () => void) => {
    h.stageSubs.push(fn);
    return () => {};
  },
  onFlyToCountry: () => () => {},
  attachStageCanvas: () => {},
  detachStageCanvas: () => {},
  emitStageFrame: () => {},
  pickPassport: () => {},
  setStageStatus: () => {},
}));
vi.mock("../../src/map/space.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/map/space.ts")>()),
  starsDataUrl: () => "data:image/png;base64,stars",
}));
vi.mock("../../src/map/navaid-icons.ts", () => ({
  ensureNavaidIcons: () => {},
  ensureBadgeIcons: () => {},
}));
vi.mock("../../src/map/plane-icon.ts", () => ({ ensurePlaneIcon: () => {} }));
vi.mock("../../src/map/palette.ts", () => ({
  onThemeChange: (fn: () => void) => {
    h.themeSubs.push(fn);
    return () => {};
  },
  isDarkTheme: () => h.dark.on,
  readMapPalette: () => ({
    sea: "#e2e6eb",
    land: "#fafafa",
    line: "#cbd0d6",
    grid: "rgba(28, 28, 30, 0.06)",
    label: "#636366",
    labelStrong: "#1c1c1e",
    halo: "#fafafa",
    route: "#007aff",
    routeTodo: "#76767a",
    aptFill: "#ffffff",
    aptRing: "#1c1c1e",
  }),
  readVisaPalette: () => ({
    sea: "#e2e6eb",
    land: "#fafafa",
    halo: "#fafafa",
    accent: "#007aff",
    free: "#0e6f6a",
    home: "#073f3c",
    easy: "#7dbdb6",
    req: "#aab1ba",
    none: "#cf9a8f",
    reqFocus: "#6b7480",
    noneFocus: "#b5654f",
  }),
}));

const STYLE = {
  version: 8,
  sources: { openmaptiles: { type: "vector", url: "https://tiles.example/planet" } },
  layers: [
    { id: "water", type: "fill", source: "openmaptiles", "source-layer": "water" },
    { id: "aeroway-line", type: "line", source: "openmaptiles", "source-layer": "aeroway" },
  ],
};

interface TestMap {
  fire(type: string, e?: unknown): void;
  styles: unknown[];
  renderWorldCopies: boolean | null;
  getProjection(): { type: string } | undefined;
  easeTo: ReturnType<typeof vi.fn>;
  opts: { transformConstrain?: Constrain };
  zoom: number;
  sources: Map<string, FakeSource>;
  querySourceFeatures: ReturnType<typeof vi.fn>;
  setFilter: ReturnType<typeof vi.fn>;
  queryResult: unknown[];
  layers: Set<string>;
  addSource: (...a: unknown[]) => void;
  addLayer: (...a: unknown[]) => void;
  setFeatureState: (...a: unknown[]) => void;
  setPaintProperty: (...a: unknown[]) => void;
  setLayoutProperty: (...a: unknown[]) => void;
  touchPitch: { enabled: boolean };
  maxPitch: number;
  pitch: number;
  terrain: unknown;
}
const theMap = () => h.maps[h.maps.length - 1] as TestMap;
const source = (id: string) => theMap().sources.get(id) as FakeSource;
const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

let startStage: typeof import("../../src/map/stage-engine.ts").startStage;
let engine: { destroy(): void } | null = null;

beforeAll(async () => {
  vi.stubGlobal("document", {
    baseURI: "http://localhost/",
    hidden: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  });
  vi.stubGlobal("addEventListener", (type: string, fn: () => void) => void h.win.set(type, fn));
  vi.stubGlobal("removeEventListener", () => {});
  vi.stubGlobal("navigator", { onLine: true });
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: true, json: async () => STYLE })),
  );
  ({ startStage } = await import("../../src/map/stage-engine.ts"));
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-10T09:00:00Z"));
  h.maps.length = 0;
  h.inView.length = 0;
  h.detailSubs.length = 0;
  h.stageSubs.length = 0;
  h.airportsFull = false;
  Object.assign(h.prefs, {
    tags: true,
    runways: true,
    vor: true,
    ndb: true,
    gates: true,
    ownGate: true,
  });
  h.stage.scene = { mode: "home", flights: [], focus: "all" };
  h.stage.frame = null;
  h.dark.on = false;
  h.win.clear();
  h.themeSubs.length = 0;
  h.container.clear();
  setSatelliteAllowed(true);
  setMapStyle("satellite");
  h.loadNavaids.mockReset();
  h.loadRunways.mockReset();
  h.loadGates.mockReset();
  h.loadAirports.mockReset();
  h.loadNavaids.mockResolvedValue([["VOR1", "VOR", 52, 5]]);
  h.loadRunways.mockResolvedValue({ EHAM: [] });
  h.loadGates.mockResolvedValue([["B32", 52.3, 4.76]]);
  h.loadAirports.mockResolvedValue(undefined);
});

afterEach(() => {
  engine?.destroy();
  engine = null;
  vi.useRealTimers();
});

/** Start the engine on a map that has loaded its style (zoom still far out: nothing loads). */
async function boot(opts: { outline?: boolean } = {}) {
  engine = startStage(
    {
      classList: { add: () => {}, toggle: () => {} },
      setAttribute: (name: string, value: string) => void h.container.set(name, value),
      style: { setProperty: (name: string, value: string) => void h.container.set(name, value) },
      clientWidth: 400,
      clientHeight: 800,
    } as never,
    opts,
  );
  await settle();
  theMap().fire("style.load");
  await settle();
}

async function zoomTo(z: number) {
  theMap().zoom = z;
  theMap().fire("zoom");
  await settle();
}

function only(on: Partial<typeof h.prefs>) {
  Object.assign(h.prefs, { tags: false, runways: false, vor: false, ndb: false, gates: false }, on);
}

describe("airport data load decision", () => {
  it("reports whether airport detail is in view for the zoom, and fetches nothing with every switch off", async () => {
    only({});
    await boot({ outline: true });
    await zoomTo(20);
    expect(h.inView.at(-1)).toBe(true);
    await zoomTo(2);
    expect(h.inView.at(-1)).toBe(false);
    expect(h.loadNavaids).not.toHaveBeenCalled();
    expect(h.loadAirports).not.toHaveBeenCalled();
    expect(h.loadRunways).not.toHaveBeenCalled();
  });

  it("fetches the navaid file from zoom 8 when the VOR switch is on, once", async () => {
    only({ vor: true });
    await boot({ outline: true });
    await zoomTo(7.99);
    expect(h.loadNavaids).not.toHaveBeenCalled();
    await zoomTo(8);
    expect(h.loadNavaids).toHaveBeenCalledTimes(1);
    expect(source(NAVAID_SOURCE).setData).toHaveBeenCalledTimes(1);
    const fc = source(NAVAID_SOURCE).setData.mock.calls[0]?.[0] as { features: unknown[] };
    expect(fc.features.length).toBeGreaterThan(0);
    await zoomTo(12);
    expect(h.loadNavaids).toHaveBeenCalledTimes(1);
    expect(h.loadRunways).not.toHaveBeenCalled();
    expect(h.loadAirports).not.toHaveBeenCalled();
  });

  it("also fetches the navaid file for the minor-beacon switch alone", async () => {
    only({ ndb: true });
    await boot({ outline: true });
    await zoomTo(8);
    expect(h.loadNavaids).toHaveBeenCalledTimes(1);
  });

  it("does not start a second navaid fetch while one is running", async () => {
    only({ vor: true });
    h.loadNavaids.mockReturnValue(new Promise(() => {}));
    await boot({ outline: true });
    await zoomTo(9);
    await zoomTo(10);
    expect(h.loadNavaids).toHaveBeenCalledTimes(1);
  });

  it("waits 15 s after a failed navaid fetch before asking again", async () => {
    only({ vor: true });
    h.loadNavaids.mockRejectedValue(new Error("offline"));
    await boot({ outline: true });
    await zoomTo(9);
    expect(h.loadNavaids).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + 14_999);
    await zoomTo(9.1);
    expect(h.loadNavaids).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + 1);
    await zoomTo(9.2);
    expect(h.loadNavaids).toHaveBeenCalledTimes(2);
  });

  it("fetches the airport list for tags from zoom 9, and only with the tags switch", async () => {
    only({ runways: true });
    await boot({ outline: true });
    await zoomTo(9);
    expect(h.loadAirports).not.toHaveBeenCalled();
    only({ tags: true });
    await zoomTo(8.99);
    expect(h.loadAirports).not.toHaveBeenCalled();
    await zoomTo(9);
    expect(h.loadAirports).toHaveBeenCalledTimes(1);
    expect(source(AIRPORT_TAG_SOURCE).setData).toHaveBeenCalledTimes(1);
  });

  it("rebuilds a tag set made from the seed list, but not before the 15 s retry time", async () => {
    only({ tags: true });
    await boot({ outline: true });
    await zoomTo(9);
    expect(h.loadAirports).toHaveBeenCalledTimes(1);
    // The bundle failed: the seed was used, so the tags are asked for again, after 15 s.
    await zoomTo(9.5);
    expect(h.loadAirports).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + 15_000);
    await zoomTo(9.6);
    expect(h.loadAirports).toHaveBeenCalledTimes(2);
    // Now the full bundle is there: the rebuild is the last one.
    h.airportsFull = true;
    vi.setSystemTime(Date.now() + 15_000);
    await zoomTo(9.7);
    expect(h.loadAirports).toHaveBeenCalledTimes(2);
    expect(source(AIRPORT_TAG_SOURCE).setData).toHaveBeenCalledTimes(2);
  });

  it("fetches the runway file from zoom 9.5 with the runway switch, and waits 15 s after a failure", async () => {
    only({ runways: true });
    h.loadRunways.mockRejectedValue(new Error("offline"));
    await boot({ outline: true });
    await zoomTo(9.49);
    expect(h.loadRunways).not.toHaveBeenCalled();
    await zoomTo(9.5);
    expect(h.loadRunways).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + 14_999);
    await zoomTo(11.1);
    expect(h.loadRunways).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + 1);
    h.loadRunways.mockResolvedValue({ EHAM: [] });
    await zoomTo(11.2);
    expect(h.loadRunways).toHaveBeenCalledTimes(2);
    expect(source(RUNWAY_SOURCE).setData).toHaveBeenCalledTimes(1);
    await zoomTo(12);
    expect(h.loadRunways).toHaveBeenCalledTimes(2);
  });

  it("fetches the gate file from zoom 10.5 with the gate switch, once, into the clustered source", async () => {
    only({ gates: true });
    await boot({ outline: true });
    await zoomTo(10.49);
    expect(h.loadGates).not.toHaveBeenCalled();
    await zoomTo(10.5);
    expect(h.loadGates).toHaveBeenCalledTimes(1);
    expect(source(GATE_SOURCE).setData).toHaveBeenCalledTimes(1);
    await zoomTo(12);
    expect(h.loadGates).toHaveBeenCalledTimes(1);
  });

  it("fetches a file the moment its switch is turned on while the map is already close", async () => {
    only({});
    await boot({ outline: true });
    await zoomTo(14);
    expect(h.loadRunways).not.toHaveBeenCalled();
    h.prefs.runways = true;
    for (const fn of h.detailSubs) fn();
    await settle();
    expect(h.loadRunways).toHaveBeenCalledTimes(1);
    expect(h.loadNavaids).not.toHaveBeenCalled();
  });

  it("does not paint a file that arrives after the stage is destroyed", async () => {
    only({ vor: true });
    let resolve: (rows: unknown[]) => void = () => {};
    h.loadNavaids.mockReturnValue(
      new Promise((r) => {
        resolve = r;
      }),
    );
    await boot({ outline: true });
    await zoomTo(9);
    const src = source(NAVAID_SOURCE);
    engine?.destroy();
    engine = null;
    resolve([["VOR1", "VOR", 52, 5]]);
    await settle();
    expect(src.setData).not.toHaveBeenCalled();
  });
});

describe("gate lookup", () => {
  const AMS_GATE = { lon: 4.77, lat: 52.31 }; // about 1.5 km from the fixture's AMS
  const FAR_GATE = { lon: 4.95, lat: 52.5 }; // well past 3 km
  const LHR_GATE = { lon: -0.44, lat: 51.47 };
  const point = (ref: unknown, at: { lon: number; lat: number }) => ({
    properties: ref === undefined ? {} : { ref },
    geometry: { type: "Point", coordinates: [at.lon, at.lat] },
  });

  function detailFlight(over: Partial<FlightView["state"]> = {}): FlightView {
    const f = flight({ id: "f1" });
    f.state = { ...f.state, depGate: "A12", arrGate: "B7", ...over };
    return f;
  }

  async function bootOnDetail(f: FlightView = detailFlight()) {
    h.stage.scene = { mode: "detail", flights: [f], focus: f.id };
    await boot();
  }

  const highlighted = () => {
    const calls = source(GATE_HL_SOURCE).setData.mock.calls;
    const last = calls.at(-1)?.[0] as { features: { properties: { ref: string } }[] } | undefined;
    return last?.features.map((x) => x.properties.ref) ?? [];
  };
  const idleAt = async (z: number) => {
    theMap().zoom = z;
    theMap().fire("idle");
    await settle();
  };

  it("queries the basemap's gate features once the map is at zoom 13", async () => {
    await bootOnDetail();
    theMap().queryResult = [point("A12", AMS_GATE)];
    await idleAt(12.99);
    expect(theMap().querySourceFeatures).not.toHaveBeenCalled();
    await idleAt(13);
    expect(theMap().querySourceFeatures).toHaveBeenCalledTimes(1);
    expect(theMap().querySourceFeatures).toHaveBeenCalledWith("openmaptiles", {
      sourceLayer: "aeroway",
      filter: ["==", ["get", "class"], "gate"],
    });
  });

  it("highlights, per target, the matching gate nearest its airport within 3 km, in target order", async () => {
    await bootOnDetail();
    theMap().queryResult = [
      point("b7", LHR_GATE),
      point("A12", FAR_GATE),
      point("A12", AMS_GATE),
      point("C3", AMS_GATE),
    ];
    await idleAt(13.4);
    expect(highlighted()).toEqual(["A12", "b7"]);
    const last = source(GATE_HL_SOURCE).setData.mock.calls.at(-1);
    const fc = last?.[0] as { features: { geometry: { coordinates: number[] } }[] };
    const coords = fc.features.map((x) => x.geometry.coordinates);
    expect(coords).toEqual([
      [AMS_GATE.lon, AMS_GATE.lat],
      [LHR_GATE.lon, LHR_GATE.lat],
    ]);
  });

  it("leaves out features that are not named points, and highlights nothing it cannot match", async () => {
    await bootOnDetail();
    theMap().queryResult = [
      point(12, AMS_GATE),
      point(undefined, AMS_GATE),
      {
        properties: { ref: "A12" },
        geometry: { type: "LineString", coordinates: [[4.77, 52.31]] },
      },
      point("A12", FAR_GATE),
    ];
    await idleAt(13.4);
    expect(highlighted()).toEqual([]);
  });

  it("keeps the first of two equally near gates with the same name", async () => {
    await bootOnDetail(detailFlight({ arrGate: null }));
    theMap().queryResult = [point("a-12", AMS_GATE), point("A12", AMS_GATE)];
    await idleAt(13.4);
    expect(highlighted()).toEqual(["a-12"]);
  });

  it("re-reads the tile gates only after the source changed or the whole zoom level did", async () => {
    await bootOnDetail();
    theMap().queryResult = [];
    await idleAt(13.2);
    await idleAt(13.8);
    expect(theMap().querySourceFeatures).toHaveBeenCalledTimes(1);
    theMap().fire("sourcedata", { sourceId: "lf-routes" });
    await idleAt(13.8);
    expect(theMap().querySourceFeatures).toHaveBeenCalledTimes(1);
    theMap().queryResult = [point("A12", AMS_GATE)];
    theMap().fire("sourcedata", { sourceId: "openmaptiles" });
    await idleAt(13.8);
    expect(theMap().querySourceFeatures).toHaveBeenCalledTimes(2);
    expect(highlighted()).toEqual(["A12"]);
    await idleAt(14.1);
    expect(theMap().querySourceFeatures).toHaveBeenCalledTimes(3);
  });

  it("filters the tile gate labels by the own-gate switch and what was found", async () => {
    await bootOnDetail();
    theMap().queryResult = [point("A12", AMS_GATE)];
    await idleAt(13.4);
    expect(theMap().setFilter).toHaveBeenLastCalledWith(
      AIRPORT_LAYER.gate,
      gateFilterFor({ ownGate: true }, [{ ref: "A12" }]),
    );
    h.prefs.ownGate = false;
    for (const fn of h.detailSubs) fn();
    await settle();
    expect(theMap().setFilter).toHaveBeenLastCalledWith(
      AIRPORT_LAYER.gate,
      gateFilterFor({ ownGate: false }, [{ ref: "A12" }]),
    );
  });

  it("drops a highlight when the scene moves to a flight without those gates", async () => {
    await bootOnDetail();
    theMap().queryResult = [point("A12", AMS_GATE)];
    await idleAt(13.4);
    expect(highlighted()).toEqual(["A12"]);
    const other = flight({ id: "f2" });
    h.stage.scene = { mode: "detail", flights: [other], focus: "f2" };
    for (const fn of h.stageSubs) fn();
    await settle();
    expect(highlighted()).toEqual([]);
  });

  it("never queries on the bundled outline map or when no flight is on detail", async () => {
    h.stage.scene = { mode: "detail", flights: [detailFlight()], focus: "f1" };
    await boot({ outline: true });
    await idleAt(14);
    expect(theMap().querySourceFeatures).not.toHaveBeenCalled();
    engine?.destroy();
    h.stage.scene = { mode: "home", flights: [], focus: "all" };
    await boot();
    await idleAt(14);
    expect(theMap().querySourceFeatures).not.toHaveBeenCalled();
  });
});

describe("the visa mode", () => {
  const scene = (filter: string) => ({
    mode: "visa",
    flights: [],
    focus: "all",
    visa: { kinds: { NL: "home", DE: "free", CN: "required" }, filter },
  });
  const notify = async () => {
    for (const fn of h.stageSubs) fn();
    await settle();
  };

  it("adds its two sources and layers once, and a pan, zoom, chip or tap never rebuilds them", async () => {
    h.stage.scene = scene("all");
    await boot();
    const m = theMap();
    expect(m.sources.has(VISA.source)).toBe(true);
    expect(m.sources.has(VISA.dotSource)).toBe(true);
    for (const id of VISA_LAYER_IDS) expect(m.layers.has(id)).toBe(true);
    const addSource = vi.spyOn(m, "addSource");
    const addLayer = vi.spyOn(m, "addLayer");
    for (const type of ["movestart", "move", "zoom", "moveend", "idle"]) m.fire(type);
    h.stage.scene = scene("required");
    h.stage.visaSel = "CN";
    await notify();
    h.stage.visaSel = null;
    await notify();
    expect(addSource).not.toHaveBeenCalled();
    expect(addLayer).not.toHaveBeenCalled();
    for (const src of [VISA.source, VISA.dotSource]) {
      expect(m.sources.get(src)?.setData).not.toHaveBeenCalled();
    }
  });

  it("selects with feature-state and repaints with paint properties", async () => {
    h.stage.scene = scene("all");
    await boot();
    const m = theMap();
    const setState = vi.spyOn(m, "setFeatureState");
    const paint = vi.spyOn(m, "setPaintProperty");
    h.stage.visaSel = "DE";
    await notify();
    expect(setState).toHaveBeenCalledWith({ source: VISA.source, id: "DE" }, { sel: true });
    h.stage.scene = scene("required");
    await notify();
    expect(paint.mock.calls.some(([id, prop]) => id === VISA.fill && prop === "fill-color")).toBe(
      true,
    );
  });

  it("gives the basemap back and hides its own layers when the page leaves", async () => {
    h.stage.scene = scene("all");
    await boot();
    const m = theMap();
    m.layers.add("water"); // the fake map only knows layers it was given
    const layout = vi.spyOn(m, "setLayoutProperty");
    h.stage.scene = { mode: "home", flights: [], focus: "all" };
    await notify();
    expect(layout).toHaveBeenCalledWith("water", "visibility", "visible");
    expect(layout).toHaveBeenCalledWith(VISA.fill, "visibility", "none");
  });
});

describe("the globe and the Map / Satellite choice", () => {
  const home = { mode: "home", flights: [], focus: "all" };
  const notify = async () => {
    for (const fn of h.stageSubs) fn();
    await settle();
  };
  const styleAt = (n: number) =>
    theMap().styles[n] as {
      projection: { type: string };
      sky?: Record<string, unknown>;
      layers: { id: string }[];
      sources: Record<string, unknown>;
    };
  const layerIds = (n: number) => styleAt(n).layers.map((l) => l.id);
  const local = () => {
    const data = new globalThis.Map<string, string>();
    const ls = {
      data,
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
    };
    vi.stubGlobal("localStorage", ls);
    return ls;
  };

  afterEach(() => {
    vi.stubGlobal("navigator", { onLine: true });
    vi.stubGlobal("localStorage", undefined);
  });

  it("opens home on a globe with the atmosphere, the imagery and no world copies", async () => {
    await boot();
    const style = styleAt(0);
    expect(style.projection).toEqual({ type: "globe" });
    expect(style.sky?.["atmosphere-blend"]).toEqual([
      "interpolate",
      ["linear"],
      ["zoom"],
      0,
      0.7,
      3,
      0.4,
      5,
      0,
    ]);
    expect(layerIds(0)).toEqual(expect.arrayContaining(["lf-bm", "lf-eox", "lf-night"]));
    expect(theMap().renderWorldCopies).toBe(false);
    expect(theMap().getProjection()).toEqual({ type: "globe" });
    expect(h.container.get("data-space")).toBe("dark");
    expect(h.container.get("--ms-stars")).toContain("url(");
  });

  it("opens the Passport routes map on a globe too", async () => {
    h.stage.scene = { mode: "passport", flights: [], focus: "all" };
    await boot();
    expect(styleAt(0).projection).toEqual({ type: "globe" });
    expect(layerIds(0)).toContain("lf-bm");
  });

  it("keeps the visa map flat: Mercator, no imagery, no night, the sea colour behind it", async () => {
    h.stage.scene = { mode: "visa", flights: [], focus: "all" };
    await boot();
    const style = styleAt(0);
    expect(style.projection).toEqual({ type: "mercator" });
    expect(style.sky).toBeUndefined();
    expect(layerIds(0)).not.toContain("lf-bm");
    expect(layerIds(0)).not.toContain("lf-night");
    expect(theMap().layers.has("lf-night")).toBe(false);
    expect(theMap().renderWorldCopies).toBe(true);
    expect(h.container.get("data-space")).toBe("none");
  });

  it("keeps the Welcome backdrop (the outline map only) flat too", async () => {
    await boot({ outline: true });
    expect(styleAt(0).projection).toEqual({ type: "mercator" });
    expect(layerIds(0)).not.toContain("lf-bm");
  });

  it("goes Mercator on the way into the visa map and back to the globe and imagery after it", async () => {
    await boot();
    h.stage.scene = { mode: "visa", flights: [], focus: "all" };
    await notify();
    expect(theMap().styles).toHaveLength(2);
    expect(styleAt(1).projection).toEqual({ type: "mercator" });
    expect(layerIds(1)).not.toContain("lf-bm");
    theMap().fire("style.load");
    await settle();
    expect(theMap().renderWorldCopies).toBe(true);
    expect(h.container.get("data-space")).toBe("none");
    h.stage.scene = home;
    await notify();
    expect(theMap().styles).toHaveLength(3);
    expect(styleAt(2).projection).toEqual({ type: "globe" });
    expect(layerIds(2)).toContain("lf-bm");
    theMap().fire("style.load");
    await settle();
    expect(theMap().renderWorldCopies).toBe(false);
    expect(h.container.get("data-space")).toBe("dark");
  });

  it("does not reload the style between home and the Passport map (both are globes)", async () => {
    await boot();
    h.stage.scene = { mode: "passport", flights: [], focus: "all" };
    await notify();
    h.stage.scene = home;
    await notify();
    expect(theMap().styles).toHaveLength(1);
  });

  it("limits the globe to a zoom floor and the poles, nothing else", async () => {
    await boot();
    const { LngLat } = await import("maplibre-gl");
    const constrain = theMap().opts.transformConstrain as Constrain;
    const low = constrain(new LngLat(10, 90), -6);
    expect(low.center).toMatchObject({ lng: 10, lat: 85 });
    expect(low.zoom).toBeGreaterThan(-1);
    expect(low.zoom).toBeLessThan(
      globeView({
        width: 400,
        height: 800,
        safeTop: 0,
        sheetTop: 500,
        wide: false,
        panelWidth: 0,
      }).zoom,
    );
    // Mercator would pull this centre south to hold the world's north edge at the top.
    expect(constrain(new LngLat(10, 80), 1.5).center.lat).toBe(80);
  });

  it("opens an empty home on the whole globe above the sheet, tilted north", async () => {
    h.stage.frame = { safeTop: 47, sheetTop: 506, settled: "low", wide: false, panelWidth: 0 };
    await boot();
    const view = globeView({
      width: 400,
      height: 800,
      safeTop: 47,
      sheetTop: 506,
      wide: false,
      panelWidth: 0,
    });
    expect(theMap().easeTo).toHaveBeenCalledWith(
      expect.objectContaining({ center: [20, 35], zoom: view.zoom, padding: view.padding }),
    );
  });

  it("swaps to the Map style on a tap on the button, and the choice persists", async () => {
    const ls = local();
    await boot();
    setMapStyle("map");
    await settle();
    expect(ls.data.get("lf.mapStyle")).toBe("map");
    expect(theMap().styles).toHaveLength(2);
    expect(layerIds(1)).not.toContain("lf-bm");
    expect(styleAt(1).projection).toEqual({ type: "globe" });
    theMap().fire("style.load");
    await settle();
    // The Map mode in the light theme sits in pale space; the night side is added at runtime.
    expect(h.container.get("data-space")).toBe("pale");
    expect(theMap().layers.has("lf-night")).toBe(true);
    expect(theMap().layers.has("lf-antarctica-mask")).toBe(true);
    setMapStyle("satellite");
    await settle();
    expect(layerIds(2)).toContain("lf-bm");
    expect(ls.data.get("lf.mapStyle")).toBe("satellite");
  });

  it("lets home tilt with two fingers up to 60 degrees, and the phone Passport map stay flat", async () => {
    await boot();
    expect(theMap().touchPitch.enabled).toBe(true);
    expect(theMap().maxPitch).toBe(60);
    engine?.destroy();
    h.maps.length = 0;
    h.stage.scene = { mode: "passport", flights: [], focus: "all" };
    await boot();
    expect(theMap().touchPitch.enabled).toBe(false);
    expect(theMap().maxPitch).toBe(0);
  });

  it("turns on 3D terrain only while tilted on the Map style, never on Satellite", async () => {
    await boot();
    theMap().pitch = 40;
    theMap().fire("pitch");
    expect(theMap().terrain).toBeNull();
    setMapStyle("map");
    await settle();
    theMap().fire("style.load");
    await settle();
    theMap().pitch = 40;
    theMap().fire("pitch");
    expect(theMap().terrain).toMatchObject({ source: "lf-dem" });
    theMap().pitch = 0;
    theMap().fire("pitch");
    expect(theMap().terrain).toBeNull();
  });

  it("keeps dark space in the Map mode in the dark theme, and in Satellite in both themes", async () => {
    h.dark.on = true;
    setMapStyle("map");
    await boot();
    expect(h.container.get("data-space")).toBe("dark");
    h.dark.on = false;
    setMapStyle("satellite");
    await settle();
    theMap().fire("style.load");
    await settle();
    expect(h.container.get("data-space")).toBe("dark");
  });

  it("falls back to the Map when the imagery fails, without touching the stored choice", async () => {
    const ls = local();
    await boot();
    for (let i = 0; i < 4; i++) theMap().fire("error", { sourceId: "lf-eox" });
    await settle();
    expect(theMap().styles).toHaveLength(2);
    expect(layerIds(1)).not.toContain("lf-bm");
    expect(styleAt(1).projection).toEqual({ type: "globe" });
    expect(getMapStyle()).toBe("satellite");
    expect(ls.data.size).toBe(0);
    // Back online: Satellite is tried again.
    theMap().fire("style.load");
    await settle();
    h.win.get("online")?.();
    await settle();
    expect(theMap().styles).toHaveLength(3);
    expect(layerIds(2)).toContain("lf-bm");
    expect(ls.data.size).toBe(0);
  });

  it("ignores a few stray imagery errors", async () => {
    await boot();
    for (let i = 0; i < 3; i++) theMap().fire("error", { sourceId: "lf-bm" });
    await settle();
    expect(theMap().styles).toHaveLength(1);
  });

  it("shows the Map offline (the outline style on the globe) and leaves the choice alone", async () => {
    const ls = local();
    vi.stubGlobal("navigator", { onLine: false });
    await boot();
    expect(layerIds(0)).not.toContain("lf-bm");
    expect(styleAt(0).projection).toEqual({ type: "globe" });
    expect(getMapStyle()).toBe("satellite");
    expect(ls.data.size).toBe(0);
    theMap().fire("style.load");
    await settle();
    expect(theMap().layers.has("lf-night")).toBe(true);
  });

  it("keeps the projection and the imagery through a theme change, adjusting only the brightness", async () => {
    await boot();
    const paint = vi.spyOn(theMap(), "setPaintProperty");
    h.dark.on = true;
    for (const fn of h.themeSubs) fn();
    await settle();
    expect(theMap().styles).toHaveLength(1);
    expect(theMap().getProjection()).toEqual({ type: "globe" });
    expect(theMap().layers.has("lf-bm")).toBe(true);
    expect(theMap().layers.has("lf-eox")).toBe(true);
    expect(paint).toHaveBeenCalledWith("lf-eox", "raster-brightness-max", 0.95);
    h.dark.on = false;
    for (const fn of h.themeSubs) fn();
    expect(paint).toHaveBeenCalledWith("lf-eox", "raster-brightness-max", 1);
    expect(h.container.get("data-space")).toBe("dark");
  });

  it("refreshes the night side every five minutes while visible, never on the flat visa map", async () => {
    await boot();
    const night = source("lf-night");
    expect(night.setData).not.toHaveBeenCalled();
    vi.advanceTimersByTime(5 * 60_000);
    expect(night.setData).toHaveBeenCalledTimes(1);
    const fc = night.setData.mock.calls[0]?.[0] as { features: unknown[] };
    expect(fc.features).toHaveLength(13);
    vi.advanceTimersByTime(5 * 60_000);
    expect(night.setData).toHaveBeenCalledTimes(2);
    engine?.destroy();
    engine = null;

    h.maps.length = 0;
    h.stage.scene = { mode: "visa", flights: [], focus: "all" };
    await boot();
    vi.advanceTimersByTime(10 * 60_000);
    expect(theMap().sources.has("lf-night")).toBe(false);
  });
});
