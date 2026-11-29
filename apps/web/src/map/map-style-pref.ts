import { createObservable, useObservableValue } from "../lib/observable.ts";

/*
 * Map or Satellite: the choice is kept per device in localStorage and Satellite is the
 * default. This is only the choice. What the stage shows can differ: offline, or when the imagery
 * fails to load, it falls back to the vector map without touching the choice (stage-engine.ts).
 *
 * Whether Satellite is offered at all is a server setting (`SATELLITE_IMAGERY`, served by
 * /api/config): the imagery is licensed for non-commercial use only, so a fresh deployment has it
 * off. The last answer is cached per device so the first paint after a restart is already right.
 */

export type MapStyleChoice = "satellite" | "map";

export const MAP_STYLE_KEY = "lf.mapStyle";

/** Last known answer of /api/config for `satelliteImagery` ("1" or "0"). */
export const SATELLITE_ALLOWED_KEY = "lf.satelliteImagery";

const changes = createObservable();
let current: MapStyleChoice | null = null;
let allowed: boolean | null = null;

function read(): MapStyleChoice {
  try {
    return localStorage.getItem(MAP_STYLE_KEY) === "map" ? "map" : "satellite";
  } catch {
    return "satellite";
  }
}

export function getMapStyle(): MapStyleChoice {
  current ??= read();
  return current;
}

export function setMapStyle(choice: MapStyleChoice) {
  if (getMapStyle() === choice) return;
  current = choice;
  try {
    localStorage.setItem(MAP_STYLE_KEY, choice);
  } catch {
    // Private mode or a full store: the choice holds for this session only.
  }
  changes.emit();
}

export function subscribeMapStyle(fn: () => void): () => void {
  return changes.subscribe(fn);
}

export function useMapStyle(): MapStyleChoice {
  return useObservableValue(changes, getMapStyle);
}

function readAllowed(): boolean {
  try {
    return localStorage.getItem(SATELLITE_ALLOWED_KEY) === "1";
  } catch {
    return false;
  }
}

/** True when the server offers the Satellite imagery. Off until the server has said yes. */
export function satelliteAllowed(): boolean {
  allowed ??= readAllowed();
  return allowed;
}

export function setSatelliteAllowed(value: boolean) {
  if (satelliteAllowed() === value) return;
  allowed = value;
  try {
    localStorage.setItem(SATELLITE_ALLOWED_KEY, value ? "1" : "0");
  } catch {
    // Private mode or a full store: the answer holds for this session only.
  }
  changes.emit();
}

export function useSatelliteAllowed(): boolean {
  return useObservableValue(changes, satelliteAllowed);
}

/**
 * Ask the server whether Satellite is on (once per app open). A failure (offline, an old server
 * without the field) leaves the cached answer alone.
 */
export async function refreshSatelliteAllowed(): Promise<void> {
  try {
    const r = await fetch("/api/config");
    if (!r.ok) return;
    const body = (await r.json()) as { satelliteImagery?: unknown };
    setSatelliteAllowed(body.satelliteImagery === true);
  } catch {
    // Keep what the device last knew.
  }
}
