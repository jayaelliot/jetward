import { createObservable, useObservableValue } from "../lib/observable.ts";

/*
 * Globe or flat map: the choice is kept per device in localStorage and the globe is the default.
 * Flat is the Mercator map every maps tool has. The Welcome backdrop is flat
 * whatever this says; this only decides the maps that would otherwise be globes.
 */

export type MapProjectionChoice = "globe" | "flat";

export const MAP_PROJECTION_KEY = "lf.mapProjection";

const changes = createObservable();
let current: MapProjectionChoice | null = null;

function read(): MapProjectionChoice {
  try {
    return localStorage.getItem(MAP_PROJECTION_KEY) === "flat" ? "flat" : "globe";
  } catch {
    return "globe";
  }
}

export function getMapProjection(): MapProjectionChoice {
  current ??= read();
  return current;
}

export function setMapProjection(choice: MapProjectionChoice) {
  if (getMapProjection() === choice) return;
  current = choice;
  try {
    localStorage.setItem(MAP_PROJECTION_KEY, choice);
  } catch {
    // Private mode or a full store: the choice holds for this session only.
  }
  changes.emit();
}

export function subscribeMapProjection(fn: () => void): () => void {
  return changes.subscribe(fn);
}

export function useMapProjection(): MapProjectionChoice {
  return useObservableValue(changes, getMapProjection);
}
