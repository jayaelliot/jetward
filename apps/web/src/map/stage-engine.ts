// The MapLibre side of the stage. Loaded with a dynamic import from MapStage.tsx, so
// the first paint never pays for MapLibre. One map instance for the whole app.
import {
  type GeoJSONSource,
  type LayerSpecification,
  LngLat,
  Map as MapLibreMap,
  setWorkerUrl,
} from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import { VISA_DOTS } from "../ref/visa-dots.ts";
import { prefersReducedMotion } from "../ui/layer.ts";
import { createAirportData } from "./airport-data.ts";
import {
  getDetailPrefs,
  setAirportDetailInView,
  subscribeAirportDetail,
} from "./airport-detail.ts";
import {
  AIRPORT_LAYER,
  AIRPORT_TAG_SOURCE,
  aerowaySourceId,
  airportDetailVisibilityOps,
  airportLayerSpecs,
  airportPaintOps,
  detailInViewAt,
  GATE_CLUSTER,
  GATE_CLUSTER_PROPERTIES,
  GATE_HL_SOURCE,
  GATE_SOURCE,
  type GateCandidate,
  type GateTarget,
  gateFilterFor,
  gateHighlightCollection,
  gateTargets,
  NAVAID_SOURCE,
  RUNWAY_SOURCE,
  ZOOM,
} from "./airport-layers.ts";
import {
  ANTARCTICA_MASK,
  antarcticaMaskPaintOps,
  basemapPaint,
  firstSymbolLayerId,
  type MapPalette,
  quietOps,
  type StyleLayerLike,
  type StyleLike,
} from "./basemap-style.ts";
import {
  boundsOf,
  COUNTRY_FLY_MS,
  cameraPadding,
  centerLatRange,
  clampZoom,
  desktopTopOf,
  EUROPE,
  type FrameMetrics,
  fitDuration,
  GLOBE_FILL,
  GLOBE_MIN_FILL,
  globeCenter,
  globeConstrain,
  globeFocus,
  globeMinZoom,
  globeRoom,
  globeView,
  globeZoomFor,
  greatCirclePoint,
  MAX_ZOOM,
  minZoomFor,
  northCenterLimit,
  PASSPORT_FIT_MS,
  type Padding,
  passportBand,
  visaRoom,
  wideBox,
  zoomForRadius,
} from "./camera.ts";
import { type CountryShapes, flyTarget } from "./country-bounds.ts";
import { FOLLOW_EASE_MS, followAfterGesture, followCentre } from "./follow.ts";
import { findGates, queryGateCandidates } from "./gate-lookup.ts";
import { getMapProjection, subscribeMapProjection } from "./map-projection-pref.ts";
import { getMapStyle, satelliteAllowed, subscribeMapStyle } from "./map-style-pref.ts";
import { ensureBadgeIcons, ensureNavaidIcons } from "./navaid-icons.ts";
import {
  NIGHT_LAYER,
  NIGHT_REFRESH_MS,
  NIGHT_SOURCE,
  NIGHT_TOTAL,
  nightBands,
  nightLayer,
  nightPaintOps,
  nightSource,
} from "./night.ts";
import { offlinePaintOps, offlinePaletteFrom } from "./offline-style.ts";
import { isDarkTheme, onThemeChange, readMapPalette, readVisaPalette } from "./palette.ts";
import {
  type BubbleCandidate,
  bubbleRadius,
  buildPassportData,
  CLUSTER_MAX_ZOOM,
  CLUSTER_RADIUS,
  EMPTY_PASSPORT,
  lineHittable,
  type PassportMapData,
  PP,
  passportLayerSpecs,
  passportLayerVisibility,
  passportPaintOps,
  pickTap,
  selectionCodes,
  selectionStates,
  TAP_PAD_PX,
  type TapCandidates,
} from "./passport-layers.ts";
import { ensurePlaneIcon } from "./plane-icon.ts";
import {
  APT_HIT_IMAGE,
  APT_HIT_PX,
  APT_SOURCE,
  buildRouteData,
  emphasisOf,
  LAYER,
  modeSizes,
  PLANE_IMAGE,
  PLANE_SOURCE,
  ROUTE_SOURCE,
  type RouteData,
  routeLayerSpecs,
  routePaintOps,
  type StageMode,
  selectHomeFlights,
} from "./route-layers.ts";
import {
  casingOf,
  satelliteCaseLayers,
  satelliteModeOps,
  satelliteOverlayOps,
  satellitePalette,
} from "./satellite-overlay.ts";
import { SAT, satelliteThemeOps } from "./satellite-style.ts";
import { spaceKind, starsDataUrl } from "./space.ts";
import {
  attachStageCanvas,
  detachStageCanvas,
  emitStageFrame,
  getStage,
  onFlyToCountry,
  pickPassport,
  pickVisa,
  type StageFrame,
  setFollow,
  setStageStatus,
  subscribeStage,
} from "./stage.ts";
import { loadStyle, tileErrorTripped } from "./style-source.ts";
import { airportCandidate, bubbleCandidate, routeCandidates } from "./tap-candidates.ts";
import { TERRAIN_EXAGGERATION, TEXTURE, TILT_MAX_PITCH, texturePaintOps } from "./texture.ts";
import {
  DOT_TAP_PX,
  type DotHit,
  homeFilter,
  pickVisaTap,
  VISA,
  VISA_CENTER,
  type VisaScene,
  visaBasemapOps,
  visaConstrain,
  visaLayerSpecs,
  visaMinZoom,
  visaPaintOps,
  visaSources,
  visaVisibility,
} from "./visa-layers.ts";

setWorkerUrl(workerUrl);

/** Plane and route refresh: every second on detail, every 20 s on home. */
const TICK_MS = { home: 20_000, detail: 1000, passport: 60_000, visa: 60_000 } as const;

const empty = { type: "FeatureCollection", features: [] } as const;
/** The visa mode before its page has said anything: every country plain land. */
const EMPTY_VISA: VisaScene = { kinds: {}, filter: "all" };
const nowSec = () => Math.floor(Date.now() / 1000);

/**
 * The default constraint keeps the whole viewport inside the world, so a low zoom with the detail
 * sheet's tall bottom padding can't put the route in the strip above the sheet (the centre would
 * need to sit below the south edge). Only the centre is kept on the map here; what lies beyond
 * the south pole is the sea colour, which joins the Antarctica-free sea, and on phones it is
 * mostly under the sheet. The north edge is held at the top of the map (`northCenterLimit`). MapLibre applies its
 * zoom limits inside the constraint, so this one must clamp the zoom itself (`minZoomFor`).
 */
function looseConstrain(lngLat: LngLat, zoom: number, minZoom: number, topPx: number) {
  const z = clampZoom(zoom, minZoom);
  const north = northCenterLimit(z, topPx);
  return {
    center: new LngLat(lngLat.lng, Math.max(-85, Math.min(north, lngLat.lat))),
    zoom: z,
  };
}

export interface StageEngine {
  destroy(): void;
}

export interface StageOptions {
  /** Always the bundled outline map, never the online style (Welcome and invite). */
  outline?: boolean;
}

export function startStage(container: HTMLElement, opts: StageOptions = {}): StageEngine {
  const outlineOnly = opts.outline === true;
  let map: MapLibreMap | null = null;
  let destroyed = false;
  let palette: MapPalette = readMapPalette();
  let vpalette = readVisaPalette();
  /** The style on the map (or loading) is the outline one. */
  let offline = outlineOnly || !navigator.onLine;
  /** Which basemap the network allows: the outline map while offline or after too many tile errors. */
  let offlineWanted = offline;
  /** The style on the map (or loading) is the Satellite one. */
  let satellite = false;
  /** The imagery failed to load: show the Map until the stage restarts, the network returns or the choice is set again. */
  let satFallback = false;
  let starsSet = false;
  let styleReady = false;
  let loadSeq = 0;
  let mode: StageMode = getStage().scene.mode;
  /** The style on the map (or loading) is flat Mercator: the Welcome backdrop, the flat choice, a visa map before its frame. */
  let flat = outlineOnly || mode === "visa";
  let data: RouteData | null = null;
  /** The Passport map's data (mode "passport") and the selection painted on it. */
  let pdata: PassportMapData | null = null;
  let pdataKey: string | null = null;
  let paintedSel = "";
  /** Route keys whose strands show now: taps ignore the strands of every other route. */
  let strandRoutes: ReadonlySet<string> = new Set();
  /** The basemap symbol layers the quiet Passport mode hid, to give back on leaving. */
  let quietHidden: string[] = [];
  let quietOn = false;
  /** The visa mode: what its basemap pass hid, what is painted, and the camera still to set. */
  let visaHidden: string[] = [];
  let visaBasemapOn = false;
  let paintedVisa: VisaScene | undefined;
  let paintedVisaSel: string | null = null;
  let visaDirty = true;
  let visaVisKey = "";
  let pendingVisaFrame = false;
  let sceneKey = "";
  let pendingFit = true;
  let fittedOnce = false;
  let userMoved = false;
  let followAt = Number.NEGATIVE_INFINITY;
  let handledRefit = getStage().refit;
  let lastFrame: StageFrame | null = null;
  let visible = getStage().visible;
  let timer: ReturnType<typeof setInterval> | null = null;
  const tileErrors: number[] = [];
  const imageryErrors: number[] = [];
  let nightTimer: ReturnType<typeof setInterval> | null = null;
  // Airport detail: data is fetched the first time the map gets close enough.
  const airportData = createAirportData({
    setSource: (id, fc) => setSourceData(id, fc),
    destroyed: () => destroyed,
  });
  /** The online basemap's vector source (it carries the gates); null on the outline map. */
  let gateSourceId: string | null = null;
  let gateCandidates: GateCandidate[] = [];
  let gateCandidateZoom: number | null = null;
  let gateCandidatesDirty = true;
  let targets: GateTarget[] = [];
  const foundGates = new Map<string, GateCandidate>();

  /**
   * Flat Mercator is wanted on the Welcome backdrop and wherever the user chose the flat map;
   * every other map is a globe, the visa map on the phone and the desktop Passport too
   * (owner, 2026-11-14). The visa page reports its frame; before it has, the map waits flat.
   */
  const wantFlat = () =>
    outlineOnly || getMapProjection() === "flat" || (mode === "visa" && getStage().frame == null);
  /** Satellite is wanted when chosen, unless the imagery failed, or this is the Welcome backdrop or the visa map. */
  const wantSatellite = () =>
    !outlineOnly &&
    mode !== "visa" &&
    !satFallback &&
    satelliteAllowed() &&
    getMapStyle() === "satellite";
  const styleOptions = () => ({
    satellite: wantSatellite(),
    flat: wantFlat(),
    dark: isDarkTheme(),
  });

  /** The map's size and the sheet, for the globe's world view; null before the page has said. */
  function frameMetrics(): FrameMetrics | null {
    const f = getStage().frame;
    if (!f) return null;
    return {
      width: container.clientWidth,
      height: container.clientHeight,
      safeTop: f.safeTop,
      sheetTop: f.sheetTop,
      wide: f.wide,
      panelWidth: f.panelWidth,
      desktop: f.desktop === true,
      desktopTop: f.desktopTop,
    };
  }

  /** The globe's lowest zoom: a smaller globe than the opening view. */
  function globeFloor(): number {
    const fm = frameMetrics();
    if (fm) return globeMinZoom(fm);
    return globeZoomFor(container.clientWidth, container.clientHeight * 0.6, GLOBE_MIN_FILL);
  }

  /** Space behind the globe: data-space on the container, which MapStage.css paints. */
  function applySpace() {
    // A flat map on imagery is dark past the poles, not the sea colour of the vector map.
    const kind = spaceKind({ flat: flat && !satellite, satellite, dark: isDarkTheme() });
    container.setAttribute("data-space", kind);
    if (kind === "dark" && !starsSet) {
      starsSet = true;
      const w = container.clientWidth || window.innerWidth || 390;
      const h = container.clientHeight || window.innerHeight || 844;
      const url = starsDataUrl(w, h);
      if (url) container.style.setProperty("--ms-stars", `url(${url})`);
    }
  }

  /** The night side is drawn on every map but the Welcome backdrop and the visa map, whose colours are other things. */
  const noNight = () => outlineOnly || (flat && mode === "visa");

  /** The night side's opacity: heavier over imagery, light over the pale Map. */
  function nightTotal(): number {
    if (satellite) return NIGHT_TOTAL.satellite;
    return isDarkTheme() ? NIGHT_TOTAL.mapDark : NIGHT_TOTAL.mapLight;
  }

  /**
   * The night layer on the Map styles (the Satellite style carries its own): over the land and
   * the Antarctica mask, under the first border or label (the outline map: under its coast).
   */
  function ensureNight() {
    const m = map;
    if (!m || !styleReady || noNight()) return;
    if (!m.getSource(NIGHT_SOURCE)) {
      m.addSource(NIGHT_SOURCE, nightSource(Date.now()) as never);
    }
    if (m.getLayer(NIGHT_LAYER)) return;
    const layers = m.getStyle().layers as unknown as StyleLayerLike[];
    const mask = layers.findIndex((l) => l.id === ANTARCTICA_MASK);
    const before = offline
      ? m.getLayer("coast")
        ? "coast"
        : undefined
      : mask >= 0
        ? layers[mask + 1]?.id
        : firstSymbolLayerId({ layers });
    m.addLayer(nightLayer(nightTotal()) as unknown as LayerSpecification, before);
  }

  /** New bands for now: every five minutes while visible, and when the app comes back. */
  function refreshNight() {
    if (!map || !styleReady || noNight() || !visible) return;
    setSourceData(NIGHT_SOURCE, nightBands(Date.now()));
  }

  function selected() {
    const { scene } = getStage();
    const now = nowSec();
    if (scene.mode === "passport" || scene.mode === "visa") return { flights: [], emphasis: null };
    if (scene.mode === "home") {
      const flights = selectHomeFlights(scene.flights, now);
      return { flights, emphasis: emphasisOf(flights, now) };
    }
    return { flights: scene.flights.filter((f) => f.id === scene.focus), emphasis: null };
  }

  function computeSceneKey(selection: ReturnType<typeof selected> = selected()): string {
    const { scene } = getStage();
    const { flights } = selection;
    return [
      scene.mode,
      scene.focus,
      getStage().inboundFocus ? "inbound" : "",
      scene.mode === "passport" ? (scene.passport?.key ?? "") : "",
      ...flights.map((f) => `${f.id}:${f.origin.iata}-${f.dest.iata}`),
    ].join("|");
  }

  function refreshData(force: boolean, selection?: ReturnType<typeof selected>) {
    if (!map || !styleReady) return;
    const { flights, emphasis } = selection ?? selected();
    const stage = getStage();
    const inbound = mode === "detail" && stage.inboundFocus ? stage.scene.focus : null;
    const next = buildRouteData(flights, nowSec(), emphasis, stage.replay, inbound);
    const same = data != null && next.key === data.key;
    data = next;
    followPlane(next);
    if (same && !force) return;
    (map.getSource(ROUTE_SOURCE) as GeoJSONSource | undefined)?.setData(next.lines as never);
    (map.getSource(APT_SOURCE) as GeoJSONSource | undefined)?.setData(next.apts as never);
    (map.getSource(PLANE_SOURCE) as GeoJSONSource | undefined)?.setData(next.planes as never);
  }

  /** Follow: ease the camera centre to the plane, at most once a second. */
  function followPlane(d: RouteData) {
    if (!map || mode !== "detail") return;
    const centre = followCentre(
      getStage().follow,
      d.planes.features[0]?.geometry.coordinates,
      followAt,
      Date.now(),
    );
    if (!centre) return;
    followAt = Date.now();
    userMoved = true; // the plane may leave the fit: no refit behind the user's back
    map.easeTo({
      center: centre,
      bearing: 0,
      duration: prefersReducedMotion() ? 0 : FOLLOW_EASE_MS,
    });
  }

  /** The Passport map's sources: filled in its mode, empty otherwise. */
  function refreshPassport(force: boolean) {
    if (!map || !styleReady) return;
    const { scene } = getStage();
    const wanted = scene.mode === "passport" ? (scene.passport ?? EMPTY_PASSPORT) : null;
    const key = wanted ? wanted.key : null;
    if (!force && key === pdataKey) return;
    pdataKey = key;
    pdata = wanted ? buildPassportData(wanted) : null;
    setSourceData(PP.routeSource, pdata?.lines ?? empty);
    setSourceData(PP.aptSource, pdata?.apts ?? empty);
    setSourceData(PP.clusterSource, pdata?.apts ?? empty);
    paintedSel = "";
    applyPassportSelection();
  }

  /** What the Passport map paints: the real selection, else a hover preview. */
  function paintedSelectionOf() {
    const st = getStage();
    return st.passportSel ?? st.passportPreview;
  }

  /** Selection as feature-state, so a tap never rebuilds a source. */
  function applyPassportSelection() {
    if (!map || !styleReady) return;
    const sel = mode === "passport" ? paintedSelectionOf() : null;
    const id = JSON.stringify([pdataKey, sel]);
    if (id === paintedSel) return;
    paintedSel = id;
    map.removeFeatureState({ source: PP.routeSource });
    map.removeFeatureState({ source: PP.aptSource });
    strandRoutes = new Set();
    // The selection's own codes: a handful of features, the only source a tap sets data on.
    setSourceData(PP.selSource, pdata ? selectionCodes(pdata, sel) : empty);
    if (pdata) {
      const states = selectionStates(pdata, sel);
      strandRoutes = states.strandRoutes;
      for (const [fid, st] of states.routes) {
        map.setFeatureState({ source: PP.routeSource, id: fid }, st);
      }
      for (const [fid, st] of states.apts) {
        map.setFeatureState({ source: PP.aptSource, id: fid }, st);
      }
    }
    // Bubbles at rest, plain dots (which can dim) while something is selected.
    applyPassportVisibility();
  }

  function applyPassportVisibility() {
    if (!map || !styleReady) return;
    const sel = mode === "passport" ? paintedSelectionOf() : null;
    for (const [id, v] of Object.entries(passportLayerVisibility(mode === "passport", !!sel))) {
      if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", v);
      // The dark casing under a Passport route on imagery shows and hides with it.
      const casing = casingOf(id);
      if (casing && map.getLayer(casing)) map.setLayoutProperty(casing, "visibility", v);
    }
    applyBasemap();
  }

  /** The basemap's labels hide and its boundary lines soften while the Passport map is up. */
  function applyPassportQuiet(force = false) {
    if (!map || !styleReady) return;
    const m = map;
    const quiet = mode === "passport";
    if (quiet === quietOn && !force) return;
    quietOn = quiet;
    const layers = m.getStyle().layers as unknown as StyleLayerLike[];
    const next = quietOps(layers, quiet, quietHidden);
    quietHidden = next.hidden;
    for (const op of next.ops) {
      if (!m.getLayer(op.id)) continue;
      if ("layout" in op) m.setLayoutProperty(op.id, op.layout, op.value);
      else m.setPaintProperty(op.id, op.paint, op.value);
    }
  }

  /** The visa mode's basemap pass: only the sea shows under the countries. */
  function applyVisaBasemap(force = false) {
    if (!map || !styleReady) return;
    const m = map;
    const on = mode === "visa";
    if (on === visaBasemapOn && !force) return;
    visaBasemapOn = on;
    const layers = m.getStyle().layers as unknown as StyleLayerLike[];
    const next = visaBasemapOps(layers, on, visaHidden, vpalette);
    visaHidden = next.hidden;
    for (const op of next.ops) {
      if (!m.getLayer(op.id)) continue;
      if ("layout" in op) m.setLayoutProperty(op.id, op.layout, op.value);
      else m.setPaintProperty(op.id, op.paint, op.value);
    }
  }

  /**
   * Both basemap passes, in an order that restores before it hides: leaving a mode gives its
   * layers back first, so the mode being entered sees them visible again.
   */
  function applyBasemap(force = false) {
    // Past the poles the container shows through: the sea colour in every mode.
    if (mode !== "visa") applyVisaBasemap(force);
    applyPassportQuiet(force);
    if (mode === "visa") applyVisaBasemap(force);
    applyTerrain();
  }

  /** The visa sources and layers: added the first time the mode is entered, then only repainted. */
  function ensureVisa() {
    const m = map;
    if (!m || !styleReady || m.getSource(VISA.source)) return;
    const src = visaSources(
      new URL(`${import.meta.env.BASE_URL}map/countries-110m.json`, document.baseURI).href,
    );
    m.addSource(VISA.source, src.countries as never);
    m.addSource(VISA.dotSource, src.dots as never);
    const beforeId = offline ? undefined : firstSymbolLayerId(m.getStyle() as unknown as StyleLike);
    for (const spec of visaLayerSpecs(vpalette)) {
      m.addLayer(spec as unknown as LayerSpecification, beforeId);
    }
    paintedVisa = undefined;
    paintedVisaSel = null;
    visaVisKey = "";
    visaDirty = true;
  }

  /**
   * The visa map's colours, home outline, visibility and selection ring. A new scene changes paint
   * expressions and one filter, the selection changes feature-state: no source is ever rebuilt.
   */
  function applyVisa() {
    const m = map;
    if (!m || !styleReady) return;
    const inVisa = mode === "visa";
    if (inVisa) ensureVisa();
    if (!m.getSource(VISA.source)) return;
    const scene = getStage().scene.visa ?? EMPTY_VISA;
    const visKey = `${inVisa}|${scene.filter}`;
    if (visKey !== visaVisKey) {
      visaVisKey = visKey;
      // The night side is no part of the visa globe: its colours are the entry rules.
      if (m.getLayer(NIGHT_LAYER)) {
        m.setLayoutProperty(NIGHT_LAYER, "visibility", inVisa ? "none" : "visible");
      }
      for (const [id, v] of Object.entries(visaVisibility(inVisa, scene.filter))) {
        if (m.getLayer(id)) m.setLayoutProperty(id, "visibility", v);
      }
    }
    if (!inVisa) return;
    if (scene !== paintedVisa || visaDirty) {
      paintedVisa = scene;
      visaDirty = false;
      type Prop = Parameters<typeof m.setPaintProperty>[1];
      type Value = Parameters<typeof m.setPaintProperty>[2];
      for (const [id, prop, value] of visaPaintOps(vpalette, scene)) {
        if (m.getLayer(id)) m.setPaintProperty(id, prop as Prop, value as Value);
      }
      m.setFilter(VISA.home, homeFilter(scene) as Parameters<typeof m.setFilter>[1]);
    }
    const sel = getStage().visaSel;
    if (sel !== paintedVisaSel) {
      m.removeFeatureState({ source: VISA.source });
      m.removeFeatureState({ source: VISA.dotSource });
      paintedVisaSel = sel;
      if (sel) {
        m.setFeatureState({ source: VISA.source, id: sel }, { sel: true });
        m.setFeatureState({ source: VISA.dotSource, id: sel }, { sel: true });
      }
    }
  }

  /**
   * The box the visa map's limits are worked out from: the whole container, or on the desktop
   * Passport the free area beside the panel (camera.visaRoom).
   */
  function visaBox(): { width: number; height: number; padding: Padding } {
    const f = getStage().frame;
    const none = { top: 0, bottom: 0, left: 0, right: 0 };
    if (!f?.desktop) {
      return { width: container.clientWidth, height: container.clientHeight, padding: none };
    }
    return visaRoom({
      width: container.clientWidth,
      height: container.clientHeight,
      safeTop: f.safeTop,
      sheetTop: f.sheetTop,
      wide: f.wide,
      panelWidth: f.panelWidth,
      desktop: true,
      desktopTop: f.desktopTop,
    });
  }

  /** Open the visa map on the world: the limits' lowest zoom, around 20 E / 22 N, no padding (desktop: the free area). */
  function frameVisa(): boolean {
    const m = map;
    // The other style is still on the map until the wanted one has loaded: wait for it.
    if (!m || !styleReady || !visible || flat !== wantFlat()) return false;
    const canvas = m.getCanvas();
    if (
      canvas.clientWidth !== container.clientWidth ||
      canvas.clientHeight !== container.clientHeight
    ) {
      m.resize();
    }
    if (!flat) {
      // The desktop visa globe: the world view in the free area, above the slot the stats strip and the cards use.
      const fm = frameMetrics();
      if (!fm) return false;
      const metrics = fm;
      const world = globeView(metrics);
      const room = globeRoom(metrics);
      const centre = globeCenter(null);
      m.jumpTo({
        center: centre,
        zoom: calibratedGlobeZoom(
          centre,
          world.padding,
          world.zoom,
          (GLOBE_FILL * Math.min(room.width, room.height)) / 2,
        ),
        padding: world.padding,
        bearing: 0,
        pitch: 0,
      });
      return true;
    }
    const box = visaBox();
    m.jumpTo({
      center: [...VISA_CENTER],
      zoom: visaMinZoom(box.width, box.height),
      padding: box.padding,
    });
    return true;
  }

  /** The countries file, fetched once for the stamps' fly-to (the visa layer's own file, so cached). */
  let countryShapes: Promise<CountryShapes | null> | null = null;
  function loadCountryShapes(): Promise<CountryShapes | null> {
    countryShapes ??= fetch(
      new URL(`${import.meta.env.BASE_URL}map/countries-110m.json`, document.baseURI).href,
    )
      .then((r) => (r.ok ? (r.json() as Promise<CountryShapes>) : null))
      .catch(() => null);
    return countryShapes;
  }

  /**
   * A stamp's fly-to: the country's box, or its dot at zoom 5, in the
   * free area beside the panel, below the top chrome and above the stats strip (Routes). The
   * camera is computed with `cameraForBounds` on the box (a single polygon's, so it never spans
   * the antimeridian) and eased there; no ring, no flash, no view change.
   */
  async function flyToCountry(iso2: string) {
    const f = getStage().frame;
    if (!map || !styleReady || !f?.desktop || !visible) return;
    const shapes = await loadCountryShapes();
    const m = map;
    if (!m || !styleReady || !shapes || destroyed) return;
    const target = flyTarget(iso2, shapes, VISA_DOTS);
    if (!target) return;
    const height = container.clientHeight;
    const padding: Padding = {
      top: desktopTopOf(f),
      left: f.panelWidth + 24,
      right: 14,
      bottom: mode === "visa" ? 12 : Math.max(12, height - f.sheetTop),
    };
    const duration = prefersReducedMotion() ? 0 : COUNTRY_FLY_MS;
    let center: [number, number];
    let zoom: number;
    if (target.kind === "point") {
      center = target.center;
      zoom = target.zoom;
    } else {
      const fit = m.cameraForBounds(target.bounds, { padding, maxZoom: MAX_ZOOM.passport });
      const [[w, s], [e, n]] = target.bounds;
      center = [(w + e) / 2, (s + n) / 2];
      zoom = Math.min(fit?.zoom ?? MAX_ZOOM.passport, MAX_ZOOM.passport);
    }
    userMoved = true;
    m.easeTo({ center, zoom, padding, bearing: 0, pitch: 0, duration });
  }

  /** A tap on the visa map: a tiny country's dot within reach wins over the country under it. */
  function onVisaClick(point: { x: number; y: number }) {
    const m = map;
    if (!m) return;
    const { x, y } = point;
    const pad = DOT_TAP_PX;
    const tapLng = m.unproject([x, y]).lng;
    const project = (c: [number, number]) => m.project(c);
    const dots: DotHit[] = [];
    for (const f of m.queryRenderedFeatures(
      [
        [x - pad, y - pad],
        [x + pad, y + pad],
      ],
      { layers: [VISA.dots] },
    )) {
      const g = f.geometry;
      const id = f.properties?.id;
      if (g.type !== "Point" || typeof id !== "string") continue;
      const c = airportCandidate(id, g.coordinates as [number, number], tapLng, project);
      dots.push({ id, dist: Math.hypot(c.x - x, c.y - y) });
    }
    const fills: string[] = [];
    for (const f of m.queryRenderedFeatures([x, y], { layers: [VISA.fill] })) {
      const id = f.properties?.id;
      if (typeof id === "string") fills.push(id);
    }
    const id = pickVisaTap(dots, fills);
    if (id) pickVisa(id);
  }

  /** A tap on the Passport map: an airport within reach wins over a route; empty map clears. */
  function onMapClick(e: { point: { x: number; y: number } }) {
    const m = map;
    if (!m || !styleReady) return;
    if (mode === "visa") {
      onVisaClick(e.point);
      return;
    }
    if (mode !== "passport") return;
    const { x, y } = e.point;
    const pad = TAP_PAD_PX;
    const box: [[number, number], [number, number]] = [
      [x - pad, y - pad],
      [x + pad, y + pad],
    ];
    const cands: TapCandidates & { bubbles: BubbleCandidate[] } = {
      apts: [],
      routes: [],
      bubbles: [],
    };
    // The map draws extra world copies: match features to the copy under the finger.
    const tapLng = m.unproject([x, y]).lng;
    const project = (c: [number, number]) => m.project(c);
    // The layers of the set that is not drawn are hidden, so the query skips them.
    for (const f of m.queryRenderedFeatures(box, {
      layers: [PP.cApt, PP.cHome, PP.apt, PP.home],
    })) {
      const g = f.geometry;
      const iata = f.properties?.iata;
      if (g.type !== "Point" || typeof iata !== "string") continue;
      cands.apts.push(airportCandidate(iata, g.coordinates as [number, number], tapLng, project));
    }
    for (const f of m.queryRenderedFeatures(box, { layers: [PP.bubble] })) {
      const g = f.geometry;
      const id = f.properties?.cluster_id;
      const n = f.properties?.point_count;
      if (g.type !== "Point" || typeof id !== "number" || typeof n !== "number") continue;
      cands.bubbles.push(
        bubbleCandidate(id, bubbleRadius(n), g.coordinates as [number, number], tapLng, project),
      );
    }
    for (const f of m.queryRenderedFeatures(box, { layers: [PP.route, PP.strand] })) {
      const g = f.geometry;
      const rk = f.properties?.rk;
      if (typeof rk !== "string" || !lineHittable(f.properties ?? {}, strandRoutes)) continue;
      const parts =
        g.type === "LineString"
          ? [g.coordinates]
          : g.type === "MultiLineString"
            ? g.coordinates
            : [];
      cands.routes.push(...routeCandidates(rk, parts as number[][][], tapLng, project));
    }
    const tap = pickTap({ x, y }, cands);
    if (tap?.kind !== "cluster") {
      pickPassport(tap);
      return;
    }
    // A bubble: ease to the zoom at which it breaks up, centred on it.
    const source = m.getSource(PP.clusterSource) as GeoJSONSource | undefined;
    const { bubble } = tap;
    userMoved = true;
    source
      ?.getClusterExpansionZoom(bubble.id)
      .then((zoom) => {
        if (destroyed || !map) return;
        map.easeTo({
          center: bubble.coord,
          zoom,
          duration: prefersReducedMotion() ? 0 : 450,
        });
      })
      .catch(() => {});
  }

  /** A gate group: ease in to the zoom at which it breaks up (the same as the Passport bubbles). */
  function onGateClusterClick(e: {
    features?: {
      properties?: Record<string, unknown>;
      geometry: { type: string; coordinates?: unknown };
    }[];
  }) {
    const f = e.features?.[0];
    const id = f?.properties?.cluster_id;
    if (!map || !f || typeof id !== "number" || f.geometry.type !== "Point") return;
    const center = f.geometry.coordinates as [number, number];
    userMoved = true;
    (map.getSource(GATE_SOURCE) as GeoJSONSource | undefined)
      ?.getClusterExpansionZoom(id)
      .then((zoom) => {
        if (destroyed || !map) return;
        map.easeTo({ center, zoom, duration: prefersReducedMotion() ? 0 : 450 });
      })
      .catch(() => {});
  }

  function setSourceData(id: string, fc: unknown) {
    (map?.getSource(id) as GeoJSONSource | undefined)?.setData(fc as never);
  }

  /** Fetch the runway and navaid files once the zoom first reaches their level (detail on). */
  function loadAirportData() {
    if (!map || !styleReady) return;
    const z = map.getZoom();
    setAirportDetailInView(detailInViewAt(z));
    // Only fetch what a switch is showing; turning one on later fetches it then.
    airportData.load(z, getDetailPrefs());
  }

  /** The flight's gates, and the same gates left out of the small gate labels under them. */
  function drawGateHighlight() {
    const found = [...foundGates.values()];
    setSourceData(GATE_HL_SOURCE, gateHighlightCollection(found));
    applyGateFilter();
  }

  /** The single-gate labels' filter alone (follows the own-gate switch), without re-setting data. */
  function applyGateFilter() {
    if (!map?.getLayer(AIRPORT_LAYER.gate)) return;
    const filter = gateFilterFor(getDetailPrefs(), [...foundGates.values()]);
    map.setFilter(AIRPORT_LAYER.gate, filter as Parameters<MapLibreMap["setFilter"]>[1]);
  }

  /** The Airport detail switches: layer visibility only, so the loaded data stays where it is. */
  function applyAirportDetail() {
    const m = map;
    if (!m || !styleReady) return;
    for (const [id, prop, value] of airportDetailVisibilityOps(getDetailPrefs())) {
      if (m.getLayer(id)) m.setLayoutProperty(id, prop, value);
    }
    applyGateFilter();
    loadAirportData();
  }

  /** The gates to find: those of the single flight on detail. A change drops what no longer applies. */
  function syncGateTargets(selection: ReturnType<typeof selected> = selected()) {
    const { flights } = selection;
    const only = flights.length === 1 ? flights[0] : undefined;
    const next = mode === "detail" && only ? gateTargets(only) : [];
    const same = next.length === targets.length && next.every((t, i) => t.key === targets[i]?.key);
    if (same) return;
    targets = next;
    let dropped = false;
    for (const k of [...foundGates.keys()]) {
      if (!next.some((t) => t.key === k)) {
        foundGates.delete(k);
        dropped = true;
      }
    }
    if (dropped) drawGateHighlight();
    lookupGates();
  }

  /**
   * Find each target gate among the loaded tile gates (close zoom, idle map; the tiles only carry
   * gates at z14): the one with that name nearest its airport, within 3 km. Nothing found means
   * no highlight, never a guess.
   */
  function lookupGates() {
    if (!map || !styleReady || !gateSourceId || targets.length === 0) return;
    const zoom = Math.floor(map.getZoom());
    if (zoom < ZOOM.gateLookup) return;
    if (gateCandidatesDirty || gateCandidateZoom !== zoom) {
      gateCandidates = queryGateCandidates(map, gateSourceId);
      gateCandidateZoom = zoom;
      gateCandidatesDirty = false;
    }
    if (findGates(gateCandidates, targets, foundGates)) drawGateHighlight();
  }

  /**
   * The zoom at which the globe's rim sits `targetR` px from the centre. MapLibre draws the globe
   * bigger than its nominal size off the equator at low zoom, so the nominal zoom is corrected by
   * what the map really projects: a point 89 degrees from the centre sits on the rim. The camera is
   * moved to measure and put back, so the caller's animation still starts where the map was.
   */
  function calibratedGlobeZoom(
    centre: [number, number],
    padding: { top: number; bottom: number; left: number; right: number },
    nominal: number,
    targetR: number,
  ): number {
    const m = map;
    if (!m) return nominal;
    const prev = { center: m.getCenter(), zoom: m.getZoom(), padding: m.getPadding() };
    let z = nominal;
    try {
      for (let i = 0; i < 3; i++) {
        m.jumpTo({ center: centre, zoom: z, padding });
        const o = m.project(centre);
        const rim = m.project(greatCirclePoint(centre, 89, 90));
        z = zoomForRadius(z, Math.hypot(rim.x - o.x, rim.y - o.y), targetR);
      }
    } catch {
      z = nominal;
    } finally {
      m.jumpTo(prev);
    }
    return Number.isFinite(z) ? z : nominal;
  }

  /** Frame the scene. Returns false when it has to wait (sheet not at its low detent). */
  function frameScene(): boolean {
    const frame = getStage().frame;
    if (!map || !styleReady || !frame || !visible) return false;
    if (!frame.wide && frame.settled !== "low") return false;
    // The flat style is still on the map while a globe one loads (leaving the visa map): wait.
    if (flat !== wantFlat()) return false;
    const coords = (mode === "passport" ? pdata?.coords : data?.coords) ?? [];
    // On the globe an empty scene opens on the world, not on Europe.
    const bounds = coords.length === 0 ? (flat ? EUROPE : null) : boundsOf(coords);
    if (!bounds && coords.length > 0) return true; // a box of no size: leave the camera where it is
    const metrics = {
      width: container.clientWidth,
      height: container.clientHeight,
      safeTop: frame.safeTop,
      sheetTop: frame.sheetTop,
      wide: frame.wide,
      panelWidth: frame.panelWidth,
      desktop: frame.desktop === true,
      desktopTop: frame.desktopTop,
    };
    const padding = cameraPadding(metrics);
    // The window may have changed size since MapLibre last measured (its resize observer is
    // async); fitting against a stale size can leave no room for the padding.
    const canvas = map.getCanvas();
    if (
      canvas.clientWidth !== container.clientWidth ||
      canvas.clientHeight !== container.clientHeight
    ) {
      map.resize();
    }
    const duration = fitDuration(
      prefersReducedMotion(),
      !fittedOnce,
      mode === "passport" ? PASSPORT_FIT_MS : undefined,
    );
    fittedOnce = true;
    if (!flat) {
      // The globe: a fit that would show less than the whole globe opens on the world instead,
      // tilted north, the whole globe above the sheet.
      const world = globeView(metrics);
      // A box too wide for a flat fit (cameraForBounds stretches it over the globe) is the world.
      const fit =
        bounds && !wideBox(bounds)
          ? map.cameraForBounds(bounds, { padding, maxZoom: MAX_ZOOM[mode] })
          : undefined;
      if (!bounds || !fit || (fit.zoom ?? 0) <= world.zoom + 0.15) {
        // Home and detail look at the flight that matters: its plane, else its route's midpoint.
        const plane = mode === "passport" ? null : data?.planes.features[0];
        const route = mode === "passport" ? null : data?.lines.features[0];
        const focus = globeFocus(
          plane ? plane.geometry.coordinates : null,
          route ? route.geometry.coordinates : null,
        );
        const centre = focus ?? globeCenter(bounds);
        const room = globeRoom(metrics);
        map.easeTo({
          center: centre,
          zoom: calibratedGlobeZoom(
            centre,
            world.padding,
            world.zoom,
            (GLOBE_FILL * Math.min(room.width, room.height)) / 2,
          ),
          padding: world.padding,
          bearing: 0,
          pitch: 0,
          duration,
        });
        return true;
      }
    }
    if (!bounds) return true;
    map.fitBounds(bounds, { padding, maxZoom: MAX_ZOOM[mode], bearing: 0, pitch: 0, duration });
    return true;
  }

  function applyMode() {
    if (!map || !styleReady) return;
    const z = modeSizes(mode);
    map.setPaintProperty(LAYER.todo, "line-width", z.todo);
    map.setPaintProperty(LAYER.gap, "line-width", z.gap);
    map.setPaintProperty(LAYER.done, "line-width", z.done);
    map.setPaintProperty(LAYER.inbound, "line-width", z.gap);
    map.setPaintProperty(LAYER.apt, "circle-radius", z.apt);
    map.setLayoutProperty(LAYER.plane, "icon-size", z.plane);
    map.setLayoutProperty(LAYER.aptHit, "icon-size", z.hit);
    if (satellite) {
      for (const [id, prop, value] of satelliteModeOps(mode)) {
        if (map.getLayer(id)) map.setPaintProperty(id, prop as "line-width", value as number);
      }
    }
  }

  function applyPalette() {
    if (!map || !styleReady) return;
    const m = map;
    const set = (id: string, prop: string, value: unknown) => {
      type Prop = Parameters<typeof m.setPaintProperty>[1];
      type Value = Parameters<typeof m.setPaintProperty>[2];
      if (m.getLayer(id)) m.setPaintProperty(id, prop as Prop, value as Value);
    };
    // On imagery our layers wear the satellite palette; the imagery itself only follows the
    // theme's brightness ceiling, so the globe stays the same.
    const ours = satellite ? satellitePalette(palette) : palette;
    if (offline) {
      for (const [id, prop, value] of offlinePaintOps(offlinePaletteFrom(palette))) {
        set(id, prop, value);
      }
    } else if (satellite) {
      for (const [id, prop, value] of satelliteThemeOps(isDarkTheme())) set(id, prop, value);
    } else {
      for (const layer of m.getStyle().layers as unknown as StyleLayerLike[]) {
        if (layer.id.startsWith("lf-")) continue;
        const paint = basemapPaint(layer, palette);
        if (!paint) continue;
        for (const [prop, value] of Object.entries(paint)) set(layer.id, prop, value);
      }
      for (const [id, prop, value] of texturePaintOps(palette)) set(id, prop, value);
    }
    for (const [id, prop, value] of antarcticaMaskPaintOps(palette)) set(id, prop, value);
    for (const [id, prop, value] of airportPaintOps(ours)) set(id, prop, value);
    for (const [id, prop, value] of routePaintOps(ours)) set(id, prop, value);
    for (const [id, prop, value] of passportPaintOps(ours)) set(id, prop, value);
    if (satellite) {
      for (const [id, prop, value] of satelliteOverlayOps(palette)) set(id, prop, value);
    }
    if (!noNight()) {
      for (const [id, prop, value] of nightPaintOps(nightTotal())) set(id, prop, value);
    }
    applySpace();
    // A theme change must leave the Passport and visa basemaps as quiet as they were.
    applyBasemap(true);
    visaDirty = true;
    applyVisa();
  }

  function restartTimer() {
    if (timer) clearInterval(timer);
    timer = null;
    if (!visible) return;
    timer = setInterval(() => {
      if (!document.hidden) refreshData(false);
    }, TICK_MS[mode]);
  }

  /** The night side moves with the sun: new bands every five minutes while the stage is visible. */
  function restartNightTimer() {
    if (nightTimer) clearInterval(nightTimer);
    nightTimer = null;
    if (!visible) return;
    nightTimer = setInterval(() => {
      if (!document.hidden) refreshNight();
    }, NIGHT_REFRESH_MS);
  }

  function onStyleLoad() {
    const m = map;
    if (!m || destroyed) return;
    styleReady = true;
    terrainOn = false;
    applyTerrain();
    // The style carries its projection; say it again in case MapLibre kept the old one across the
    // swap. Globe maps draw no world copies: the globe is one world.
    const projection = flat ? "mercator" : "globe";
    if (m.getProjection()?.type !== projection) m.setProjection({ type: projection });
    m.setRenderWorldCopies(flat);
    // Past the south pole (flat maps) MapLibre draws nothing, so the container shows through: the
    // sea colour, which joins the sea where Antarctica used to be (it is no longer drawn).
    // On the globe the container is space.
    applySpace();
    ensureNight();
    ensurePlaneIcon(m, PLANE_IMAGE);
    ensureNavaidIcons(m);
    ensureBadgeIcons(m);
    if (!m.hasImage(APT_HIT_IMAGE)) {
      const n = APT_HIT_PX;
      m.addImage(APT_HIT_IMAGE, { width: n, height: n, data: new Uint8Array(n * n * 4) });
    }
    const style = m.getStyle();
    const beforeId = offline ? undefined : firstSymbolLayerId(style as unknown as StyleLike);
    for (const id of [ROUTE_SOURCE, APT_SOURCE, PLANE_SOURCE]) {
      if (!m.getSource(id)) m.addSource(id, { type: "geojson", data: empty as never });
    }
    // The Passport map's sources promote a property to the feature id, for feature-state.
    for (const [id, promoteId] of [
      [PP.routeSource, "id"],
      [PP.aptSource, "iata"],
    ] as const) {
      if (!m.getSource(id)) {
        m.addSource(id, { type: "geojson", data: empty as never, promoteId });
      }
    }
    // The same airports, clustered below zoom 4, and the selection's few codes.
    if (!m.getSource(PP.clusterSource)) {
      m.addSource(PP.clusterSource, {
        type: "geojson",
        data: empty as never,
        cluster: true,
        clusterRadius: CLUSTER_RADIUS,
        clusterMaxZoom: CLUSTER_MAX_ZOOM,
        clusterProperties: { home: ["any", ["get", "home"]] },
      });
    }
    if (!m.getSource(PP.selSource))
      m.addSource(PP.selSource, { type: "geojson", data: empty as never });
    // The basemap is new: nothing of it is quiet yet.
    quietOn = false;
    quietHidden = [];
    visaBasemapOn = false;
    visaHidden = [];
    visaVisKey = "";
    // Airport detail goes under the routes and the plane, over the basemap's lines.
    gateSourceId = offline ? null : aerowaySourceId((style as unknown as StyleLike).layers);
    gateCandidates = [];
    gateCandidateZoom = null;
    gateCandidatesDirty = true;
    const loaded = airportData.current();
    const detailData: [string, unknown][] = [
      [RUNWAY_SOURCE, loaded.runways],
      [NAVAID_SOURCE, loaded.navaids],
      [AIRPORT_TAG_SOURCE, loaded.tags],
      [GATE_HL_SOURCE, gateHighlightCollection([...foundGates.values()])],
    ];
    for (const [id, fc] of detailData) {
      if (!m.getSource(id)) m.addSource(id, { type: "geojson", data: (fc ?? empty) as never });
    }
    // Every gate in the world, grouped into count badges by the source until zoomed in close.
    if (!m.getSource(GATE_SOURCE)) {
      m.addSource(GATE_SOURCE, {
        type: "geojson",
        data: (loaded.gates ?? empty) as never,
        cluster: true,
        ...GATE_CLUSTER,
        clusterProperties: GATE_CLUSTER_PROPERTIES as never,
      });
    }
    const airport = airportLayerSpecs(palette);
    for (const spec of airport.under as { id: string }[]) {
      if (!m.getLayer(spec.id)) m.addLayer(spec as unknown as LayerSpecification, beforeId);
    }
    const specs = routeLayerSpecs(palette, mode);
    for (const spec of specs.routes) {
      if (!m.getLayer(spec.id)) m.addLayer(spec as unknown as LayerSpecification, beforeId);
    }
    const passport = passportLayerSpecs(palette);
    for (const spec of passport.routes) {
      if (!m.getLayer(spec.id)) m.addLayer(spec as unknown as LayerSpecification, beforeId);
    }
    // On imagery the flown route and the Passport routes get a casing, under their lines.
    if (satellite) {
      for (const { spec, before } of satelliteCaseLayers(mode, passport.routes)) {
        const id = spec.id as string;
        if (!m.getLayer(id)) m.addLayer(spec as unknown as LayerSpecification, before);
      }
    }
    for (const spec of airport.highlight as { id: string }[]) {
      if (!m.getLayer(spec.id)) m.addLayer(spec as unknown as LayerSpecification);
    }
    for (const spec of specs.top) {
      if (!m.getLayer(spec.id)) m.addLayer(spec as unknown as LayerSpecification);
    }
    for (const spec of passport.top) {
      if (!m.getLayer(spec.id)) m.addLayer(spec as unknown as LayerSpecification);
    }
    applyPalette();
    data = null;
    const selection = selected();
    refreshData(true, selection);
    applyPassportVisibility();
    refreshPassport(true);
    if (mode === "visa") pendingVisaFrame = !frameVisa();
    else if (pendingFit || !fittedOnce) pendingFit = !frameScene();
    setStageStatus({ offline, unavailable: false, satellite });
    // Glass buttons over the map copy a frame; after a style switch the last one they got may be
    // the old style's. An idle map draws nothing, so ask for one more once this one has settled.
    m.once("idle", () => m.triggerRepaint());
    applyAirportDetail();
    drawGateHighlight();
    syncGateTargets(selection);
    lookupGates();
  }

  /**
   * Load the style the network, the map choice and the mode call for, when it is not the one on the
   * map: outline or online, Satellite or Map, globe or flat (the visa map). The
   * satellite choice itself is never touched here: a fallback only changes what is shown.
   */
  async function switchStyle(wantOffline: boolean = offlineWanted) {
    offlineWanted = wantOffline;
    if (!map || destroyed || outlineOnly) return;
    const opts = styleOptions();
    const wantSat = opts.satellite && !wantOffline;
    if (styleReady && wantOffline === offline && wantSat === satellite && opts.flat === flat)
      return;
    const seq = ++loadSeq;
    const style = await loadStyle(
      wantOffline,
      () => palette,
      (off) => {
        offline = off;
      },
      opts,
    );
    if (destroyed || seq !== loadSeq || !map) return;
    satellite = opts.satellite && !offline;
    flat = opts.flat;
    styleReady = false;
    tileErrors.length = 0;
    imageryErrors.length = 0;
    map.setStyle(style, { diff: false });
  }

  function onChange() {
    if (destroyed) return;
    const st = getStage();
    const selection = selected();
    if (st.visible !== visible) {
      visible = st.visible;
      restartTimer();
      restartNightTimer();
      if (visible && map) {
        map.resize();
        refreshData(true, selection);
        refreshNight();
      }
    }
    if (st.scene.mode !== mode) {
      const wasPassport = mode === "passport";
      const wasVisa = mode === "visa";
      mode = st.scene.mode;
      applyMode();
      applyPassportVisibility();
      restartTimer();
      // Into or out of the Passport map the camera jumps rather than flying across the world.
      if (wasPassport || wasVisa || mode === "passport") {
        fittedOnce = false;
        userMoved = false;
      }
      if (mode === "visa") pendingVisaFrame = true;
      // Into or out of the visa map the style changes: flat Mercator there, a globe elsewhere.
      void switchStyle();
    }
    syncGateTargets(selection);
    const key = computeSceneKey(selection);
    if (key !== sceneKey) {
      sceneKey = key;
      pendingFit = true;
      refreshData(true, selection);
    } else {
      refreshData(false, selection);
    }
    refreshPassport(false);
    applyPassportSelection();
    applyVisa();
    if (st.refit !== handledRefit) {
      handledRefit = st.refit;
      userMoved = false;
      pendingFit = true;
      // The desktop Passport's Reset view in the Visa view: back to the opening world view.
      if (mode === "visa" && st.frame?.desktop) pendingVisaFrame = true;
    }
    const f = st.frame;
    const frameMoved =
      f != null &&
      (lastFrame == null ||
        f.sheetTop !== lastFrame.sheetTop ||
        f.wide !== lastFrame.wide ||
        f.panelWidth !== lastFrame.panelWidth ||
        f.desktop !== lastFrame.desktop ||
        f.desktopTop !== lastFrame.desktopTop ||
        (f.settled === "low" && lastFrame.settled !== "low"));
    lastFrame = f;
    // The desktop frame may arrive after the visa mode did: the style follows it (globe, not flat).
    if (frameMoved && mode === "visa" && flat !== wantFlat()) {
      pendingVisaFrame = true;
      void switchStyle();
    }
    applyInput();
    if (mode === "visa") {
      if (pendingVisaFrame) pendingVisaFrame = !frameVisa();
      else if (frameMoved && !userMoved && f) frameVisa();
    } else if (pendingFit) pendingFit = !frameScene();
    else if (frameMoved && !userMoved) frameScene();
  }

  /**
   * Spin and tilt on the desktop Passport's globe; two-finger tilt (and the mouse's
   * right-drag) on the home and flight-detail maps, so the relief can be seen from the side.
   * Everywhere else flat and north-up.
   */
  let inputOn = false;
  let tiltOn = false;
  function applyInput() {
    if (!map) return;
    // The flat map is Mercator with no spin or tilt, on the desktop too.
    const want =
      (mode === "passport" || mode === "visa") &&
      getStage().frame?.desktop === true &&
      getMapProjection() !== "flat";
    const tilt = !outlineOnly && (mode === "home" || mode === "detail");
    if (want === inputOn && tilt === tiltOn) return;
    inputOn = want;
    tiltOn = tilt;
    map.setMaxPitch(want || tilt ? TILT_MAX_PITCH : 0);
    if (tilt) map.touchPitch.enable();
    else map.touchPitch.disable();
    if (want) {
      map.dragRotate.enable();
      map.keyboard.enableRotation();
      return;
    }
    if (!tilt && (map.getBearing() !== 0 || map.getPitch() !== 0)) {
      map.jumpTo({ bearing: 0, pitch: 0 });
    }
    map.dragRotate.disable();
    map.keyboard.disableRotation();
  }

  /** Real 3D terrain only while the view is tilted and the style has the elevation source. */
  let terrainOn = false;
  function applyTerrain() {
    const m = map;
    if (!m || !styleReady) return;
    const want =
      m.getPitch() > 1 &&
      mode !== "visa" &&
      !offline &&
      !satellite &&
      !!m.getSource(TEXTURE.demSource);
    if (want === terrainOn) return;
    terrainOn = want;
    m.setTerrain(want ? { source: TEXTURE.demSource, exaggeration: TERRAIN_EXAGGERATION } : null);
  }

  async function boot() {
    const opts = styleOptions();
    const style = await loadStyle(
      offline,
      () => palette,
      (off) => {
        offline = off;
      },
      opts,
    );
    if (destroyed) return;
    satellite = opts.satellite && !offline;
    flat = opts.flat;
    let minZoom = minZoomFor(container.clientWidth);
    /** On the Passport map the world must also fill the band between the chips and the card. */
    const bandNow = () => {
      const frame = getStage().frame;
      if (mode !== "passport" || !frame) return null;
      return passportBand(
        {
          width: container.clientWidth,
          height: container.clientHeight,
          safeTop: frame.safeTop,
          sheetTop: frame.sheetTop,
          wide: frame.wide,
          panelWidth: frame.panelWidth,
          desktop: frame.desktop === true,
          desktopTop: frame.desktopTop,
        },
        map?.getPadding(),
      );
    };
    try {
      map = new MapLibreMap({
        container,
        style,
        center: [10, 50],
        zoom: 2.5,
        dragRotate: false,
        // Inert while dragRotate is off; true so the desktop Passport's drag-rotate also tilts.
        pitchWithRotate: true,
        touchPitch: false,
        maxPitch: 0,
        cooperativeGestures: false,
        attributionControl: false,
        renderWorldCopies: flat,
        fadeDuration: 150,
        // The centre point sits halfway between the map's paddings (MapLibre's camera padding).
        transformConstrain: (lngLat, zoom) => {
          if (!flat) {
            // The globe: a zoom floor and no poles, nothing else (the limits below are Mercator's).
            const g = globeConstrain(lngLat.lng, lngLat.lat, zoom, globeFloor());
            return { center: new LngLat(g.lng, g.lat), zoom: g.zoom };
          }
          if (mode === "visa") {
            const box = visaBox();
            const v = visaConstrain(lngLat, zoom, box.width, box.height);
            return { center: new LngLat(v.lng, v.lat), zoom: v.zoom };
          }
          const pad = map?.getPadding();
          const topPx = (container.clientHeight + (pad?.top ?? 0) - (pad?.bottom ?? 0)) / 2;
          const band = bandNow();
          if (band) {
            const z = clampZoom(zoom, band.minZoom);
            const [south, north] = centerLatRange(z, band);
            const lat = Math.max(south, Math.min(north, lngLat.lat));
            return { center: new LngLat(lngLat.lng, lat), zoom: z };
          }
          return looseConstrain(lngLat, zoom, minZoom, topPx);
        },
      });
    } catch {
      // No WebGL: the stage stays its sea colour; the list still works.
      setStageStatus({ offline, unavailable: true });
      return;
    }
    const m = map;
    // Dev server only (stripped from the build): scripts/design/shot-app.mjs moves the camera with it.
    if (import.meta.env.DEV) (globalThis as unknown as { __lfMap?: MapLibreMap }).__lfMap = m;
    m.touchZoomRotate.disableRotation();
    m.keyboard.disableRotation();
    applyInput();
    m.on("style.load", onStyleLoad);
    m.on("pitch", applyTerrain);
    // Liquid-glass buttons copy this canvas; they can only read it inside the render event.
    m.on("render", emitStageFrame);
    attachStageCanvas(m.getCanvas(), () => m.triggerRepaint());
    m.on("resize", () => {
      minZoom = minZoomFor(m.getContainer().clientWidth);
      const floor = !flat
        ? globeFloor()
        : mode === "visa"
          ? visaMinZoom(visaBox().width, visaBox().height)
          : (bandNow()?.minZoom ?? minZoom);
      if (m.getZoom() < floor) m.jumpTo({ zoom: floor });
      // A new container size re-sizes the world view too, unless the user has moved the map.
      else if (!flat && !userMoved && fittedOnce && !pendingFit) frameScene();
    });
    const moved = (e: { originalEvent?: unknown }) => {
      if (e.originalEvent) userMoved = true;
      if (!followAfterGesture(true, e)) setFollow(false);
    };
    m.on("click", onMapClick);
    m.on("click", AIRPORT_LAYER.gateCluster, onGateClusterClick);
    m.on("zoom", loadAirportData);
    m.on("sourcedata", (e) => {
      if (e.sourceId === gateSourceId) gateCandidatesDirty = true;
    });
    m.on("idle", lookupGates);
    m.on("dragstart", moved);
    m.on("zoomstart", moved);
    m.on("error", (e) => {
      const sourceId = (e as { sourceId?: string }).sourceId;
      if (sourceId === SAT.bmSource || sourceId === SAT.eoxSource) {
        // The imagery is failing: show the Map for now. The stored choice stays Satellite.
        if (satellite && tileErrorTripped(imageryErrors, Date.now())) {
          satFallback = true;
          void switchStyle();
        }
        return;
      }
      if (offline || sourceId !== "openmaptiles") return;
      if (tileErrorTripped(tileErrors, Date.now())) void switchStyle(true);
    });
    sceneKey = computeSceneKey();
    restartTimer();
    restartNightTimer();
  }

  const onOnline = () => {
    satFallback = false; // the network is back: try the imagery again
    void switchStyle(false);
  };
  const onOffline = () => void switchStyle(true);
  const onVisible = () => {
    if (document.hidden) return;
    refreshData(false);
    refreshNight();
  };
  // Tapping Map / Satellite (or setting the choice again after a fallback) loads the other style.
  const stopMapStyle = subscribeMapStyle(() => {
    satFallback = false;
    void switchStyle();
  });
  // Globe or flat (the button): another style, framed again from the opening view.
  const stopProjection = subscribeMapProjection(() => {
    if (wantFlat() === flat) return;
    fittedOnce = false;
    userMoved = false;
    pendingFit = true;
    if (mode === "visa") pendingVisaFrame = true;
    applyInput();
    void switchStyle();
  });
  const stopTheme = onThemeChange(() => {
    palette = readMapPalette();
    vpalette = readVisaPalette();
    applyPalette();
  });
  const unsubscribe = subscribeStage(onChange);
  const stopFly = onFlyToCountry((iso2) => void flyToCountry(iso2));
  const stopDetail = subscribeAirportDetail(applyAirportDetail);
  addEventListener("online", onOnline);
  addEventListener("offline", onOffline);
  document.addEventListener("visibilitychange", onVisible);
  void boot();

  return {
    destroy() {
      destroyed = true;
      unsubscribe();
      stopFly();
      stopDetail();
      setAirportDetailInView(false);
      stopTheme();
      stopMapStyle();
      stopProjection();
      if (nightTimer) clearInterval(nightTimer);
      removeEventListener("online", onOnline);
      removeEventListener("offline", onOffline);
      document.removeEventListener("visibilitychange", onVisible);
      if (timer) clearInterval(timer);
      if (map) detachStageCanvas();
      map?.remove();
      map = null;
    },
  };
}
