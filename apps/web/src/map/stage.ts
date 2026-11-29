import type { FlightView } from "@jetward/core";
import { createObservable, useObservableValue } from "../lib/observable.ts";
import type { PassportScene, PassportSelection } from "./passport-layers.ts";
import type { StageMode } from "./route-layers.ts";
import type { VisaScene } from "./visa-layers.ts";

/*
 * The one map behind the app, as seen by pages. Pages describe what the map should
 * show with `setScene`, the sheet reports where it sits with `setStageFrame`, and `refitStage`
 * frames the scene again (Show my flights). MapStage.tsx loads MapLibre lazily and applies these;
 * nothing here imports MapLibre, so pages can call it before the map exists.
 */

export interface StageScene {
  mode: StageMode;
  /** Flights to draw. Home passes the whole list and the stage picks its routes. */
  flights: readonly FlightView[];
  /** "all" frames every drawn route; a flight id frames that one (detail). */
  focus: "all" | string;
  /** The routes and airports of the Passport map (mode "passport"). */
  passport?: PassportScene;
  /** What the Where-can-I-go map colours (mode "visa"); the stage only repaints it. */
  visa?: VisaScene;
}

export interface StageFrame {
  safeTop: number;
  /** The sheet's top at its low detent (px from the frame top). */
  sheetTop: number;
  /** Where the sheet is: fits wait for "low"; "high" and "moving" never refit. */
  settled: "low" | "high" | "moving";
  wide: boolean;
  panelWidth: number;
  /** Desktop tier: the wide fit honours sheetTop, and the globe spins and tilts. */
  desktop?: boolean;
  /** Desktop Passport: px from the frame top to the bottom of the top-centre chrome plus air; the camera's top reserve. */
  desktopTop?: number | undefined;
}

export interface StageStatus {
  /** The map is showing the bundled outline style. */
  offline: boolean;
  /** No WebGL: the map is just its sea colour. */
  unavailable: boolean;
  /** The map shows satellite imagery now (the choice, minus the offline and failure fallbacks). */
  satellite?: boolean;
}

/** Replay of a landed flight: the plane drawn where it was at `at`. */
export interface StageReplay {
  id: string;
  at: number;
}

type Listener = () => void;

const state = {
  scene: { mode: "home", flights: [], focus: "all" } as StageScene,
  frame: null as StageFrame | null,
  visible: true,
  /** Bumped by refitStage; the engine compares it to the last one it handled. */
  refit: 0,
  status: { offline: false, unavailable: false } as StageStatus,
  replay: null as StageReplay | null,
  /** Follow the plane on the detail map: the engine eases the camera to it. Off by default. */
  follow: false,
  /** Inbound focus: the detail map frames our aircraft and our origin, with a dashed line between. */
  inboundFocus: false,
  passportSel: null as PassportSelection,
  /** A hover preview (desktop Top lists): painted like a selection while there is none; never picked. */
  passportPreview: null as PassportSelection,
  /** The country ringed on the visa map (the page owns it, the engine paints it). */
  visaSel: null as string | null,
};
// Separate channels: stage state and status iterate live; picks and frames iterate a copy.
const stageChanges = createObservable();
const pickChanges = createObservable<[PassportSelection]>({ snapshot: true });
const visaPickChanges = createObservable<[string]>({ snapshot: true });
const statusChanges = createObservable();
const flyChanges = createObservable<[string]>({ snapshot: true });
const emit = () => stageChanges.emit();

export const getStage = () => state;

export function subscribeStage(fn: Listener): () => void {
  return stageChanges.subscribe(fn);
}

/** What the map shows. Cheap to call on every render: identical scenes are ignored. */
export function setScene(scene: StageScene) {
  const s = state.scene;
  if (
    s.mode === scene.mode &&
    s.focus === scene.focus &&
    s.flights === scene.flights &&
    s.passport === scene.passport &&
    s.visa === scene.visa
  ) {
    return;
  }
  // Follow belongs to one flight's detail map: leaving it or changing flight ends it.
  if (state.follow && (scene.mode !== "detail" || scene.focus !== s.focus)) state.follow = false;
  // Likewise the inbound focus: it ends with the sheet (or when another flight opens).
  if (state.inboundFocus && (scene.mode !== "detail" || scene.focus !== s.focus)) {
    state.inboundFocus = false;
  }
  state.scene = scene;
  emit();
}

/** Follow the plane on the detail map. The engine turns it off again on any drag or zoom. */
export function setFollow(on: boolean) {
  if (state.follow === on) return;
  state.follow = on;
  emit();
}

/** Frame the inbound aircraft and our origin on the detail map; false returns to the normal fit. */
export function setInboundFocus(on: boolean) {
  if (state.inboundFocus === on) return;
  state.inboundFocus = on;
  emit();
}

export const useInboundFocus = (): boolean =>
  useObservableValue(stageChanges, () => state.inboundFocus);

export const useFollow = (): boolean => useObservableValue(stageChanges, () => state.follow);

/** The Passport map's scene and frame in one step, so the engine fits once, with the right padding. */
export function setPassportView(scene: StageScene, frame: StageFrame) {
  state.scene = scene;
  state.frame = frame;
  emit();
}

/** The page leaving a full-screen map: the next page reports its own frame. */
export function clearStageFrame() {
  state.frame = null;
}

/** What the Passport map highlights (the page owns the selection; the engine paints it). */
export function setPassportSelection(sel: PassportSelection) {
  const a = state.passportSel;
  if (a === sel || (a && sel && JSON.stringify(a) === JSON.stringify(sel))) return;
  state.passportSel = sel;
  emit();
}

/**
 * A preview the engine paints like a selection, only while there is no real one. It never reaches
 * `onPassportPick` and never opens a card; the page clears it when the pointer leaves.
 */
export function setPassportPreview(sel: PassportSelection) {
  const a = state.passportPreview;
  if (a === sel || (a && sel && JSON.stringify(a) === JSON.stringify(sel))) return;
  state.passportPreview = sel;
  emit();
}

/** The engine reports a tap on the Passport map; the page decides what it selects. */
export function pickPassport(sel: PassportSelection) {
  pickChanges.emit(sel);
}

export function onPassportPick(fn: (sel: PassportSelection) => void): () => void {
  return pickChanges.subscribe(fn);
}

/** What the visa map rings (a country id, or none). */
export function setVisaSelection(id: string | null) {
  if (state.visaSel === id) return;
  state.visaSel = id;
  emit();
}

/** The engine reports a tap on a country (or a tiny country's dot); the page opens its sheet. */
export function pickVisa(id: string) {
  visaPickChanges.emit(id);
}

export function onVisaPick(fn: (id: string) => void): () => void {
  return visaPickChanges.subscribe(fn);
}

export function setStageFrame(frame: StageFrame) {
  const f = state.frame;
  if (
    f &&
    f.safeTop === frame.safeTop &&
    f.sheetTop === frame.sheetTop &&
    f.settled === frame.settled &&
    f.wide === frame.wide &&
    f.panelWidth === frame.panelWidth &&
    f.desktop === frame.desktop &&
    f.desktopTop === frame.desktopTop
  ) {
    return;
  }
  state.frame = frame;
  emit();
}

/** Show the map (home and, later, detail) or hide it while a page covers the screen. */
export function setStageVisible(visible: boolean) {
  if (state.visible === visible) return;
  state.visible = visible;
  emit();
}

/** Move the replayed plane, or end the replay with null. */
export function setReplay(replay: StageReplay | null) {
  const r = state.replay;
  if (r === replay || (r && replay && r.id === replay.id && r.at === replay.at)) return;
  state.replay = replay;
  emit();
}

/**
 * Fly the camera to a country (desktop Passport stamps): its box, or its dot at zoom 5.
 * A command, not state: nothing happens before the map is ready or when the stage has no frame.
 */
export function flyToCountry(iso2: string) {
  flyChanges.emit(iso2);
}

export function onFlyToCountry(fn: (iso2: string) => void): () => void {
  return flyChanges.subscribe(fn);
}

/** "Show my flights": forget that the user moved the map and frame the scene again. */
export function refitStage() {
  state.refit++;
  emit();
}

export function setStageStatus(status: StageStatus) {
  const now = state.status;
  if (
    status.offline === now.offline &&
    status.unavailable === now.unavailable &&
    (status.satellite ?? false) === (now.satellite ?? false)
  ) {
    return;
  }
  state.status = status;
  statusChanges.emit();
}

export function useStageStatus(): StageStatus {
  return useObservableValue(statusChanges, () => state.status);
}

/*
 * The stage canvas hub (liquid-glass map buttons). The engine registers the map's canvas and a
 * repaint callback; glass buttons subscribe to frames and copy the pixels under themselves. The
 * map's WebGL canvas keeps no drawing buffer, so it can only be read synchronously inside the
 * frame event: `emitStageFrame` is called from the map's `render` event and nowhere else.
 */
let stageCanvas: HTMLCanvasElement | null = null;
let stageRepaint: (() => void) | null = null;
// Snapshot emit: a listener may unsubscribe itself (or others) from inside the frame call.
const frameChanges = createObservable({ snapshot: true });

/** Register the map's canvas and wake it: a first render gives waiting buttons their first frame. */
export function attachStageCanvas(canvas: HTMLCanvasElement, repaint: () => void) {
  stageCanvas = canvas;
  stageRepaint = repaint;
  repaint();
}

/** The map is gone: glass buttons get one last call so they can fall back to CSS glass. */
export function detachStageCanvas() {
  stageCanvas = null;
  stageRepaint = null;
  emitStageFrame();
}

export const getStageCanvas = () => stageCanvas;

/** Called for every map frame (and on detach). Returns an unsubscribe. */
export function onStageFrame(fn: () => void): () => void {
  return frameChanges.subscribe(fn);
}

/** Tell the subscribers a frame was just drawn. Must run inside the map's render event. */
export function emitStageFrame() {
  frameChanges.emit();
}

/** Ask the map for a frame, so an idle map still produces one (a button just mounted). */
export function requestStageFrame() {
  stageRepaint?.();
}
