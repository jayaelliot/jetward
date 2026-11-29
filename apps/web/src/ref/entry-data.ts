import type { VisaMatrix } from "@jetward/core";
import { useEffect, useState } from "preact/hooks";

/**
 * The bundled entry-rules matrix (/ref/visa-matrix.json, precached by the service worker, so it
 * works offline). Loaded lazily, once; a failure is kept as a state the screen can show, and
 * `retryEntryData()` tries again. Compact format: see packages/core/src/visa/entry.ts.
 *
 * The public repository does not ship the file (`pnpm ref:visa` generates it, see
 * scripts/ref/fetch-visa-data.mjs). When the server has none, the answer is a 404 or the app's own
 * page (the single-page fallback): that is "absent", an empty state with no retry, not an error.
 */
export type EntryDataState =
  | { status: "loading"; matrix: null }
  | { status: "ready"; matrix: VisaMatrix }
  | { status: "absent"; matrix: null }
  | { status: "error"; matrix: null };

const LOADING: EntryDataState = { status: "loading", matrix: null };
const ABSENT: EntryDataState = { status: "absent", matrix: null };
const ERROR: EntryDataState = { status: "error", matrix: null };

let state: EntryDataState = LOADING;
let pending: Promise<EntryDataState> | null = null;
const subs = new Set<() => void>();

function set(next: EntryDataState) {
  state = next;
  for (const s of subs) s();
}

/** True when `v` has the shape entryFor() reads; a corrupt or truncated file fails here. */
export function isVisaMatrix(v: unknown): v is VisaMatrix {
  if (!v || typeof v !== "object") return false;
  const m = v as Record<string, unknown>;
  return (
    typeof m.dataDate === "string" &&
    typeof m.source === "string" &&
    Array.isArray(m.countries) &&
    m.countries.every((c) => typeof c === "string") &&
    Array.isArray(m.categories) &&
    typeof m.rows === "object" &&
    m.rows !== null &&
    Object.values(m.rows).every((r) => typeof r === "string") &&
    (m.overrides === undefined ||
      (Array.isArray(m.overrides) &&
        m.overrides.every(
          (o) =>
            o !== null &&
            typeof o === "object" &&
            typeof o.passport === "string" &&
            typeof o.destination === "string" &&
            typeof o.category === "string" &&
            typeof o.checked === "string" &&
            (o.until === null || typeof o.until === "string"),
        )))
  );
}

export const getEntryData = (): EntryDataState => state;

export function loadEntryData(): Promise<EntryDataState> {
  if (state.status === "ready") return Promise.resolve(state);
  pending ??= fetch("/ref/visa-matrix.json")
    .then(async (r): Promise<EntryDataState> => {
      if (r.status === 404) return ABSENT;
      if (!r.ok) return ERROR;
      const text = await r.text();
      // No file: the single-page fallback answers with the app's own HTML page.
      if (text.trimStart().startsWith("<")) return ABSENT;
      const json: unknown = JSON.parse(text);
      return isVisaMatrix(json) ? { status: "ready", matrix: json } : ERROR;
    })
    .catch((): EntryDataState => ERROR)
    .then((next) => {
      pending = null;
      set(next);
      return next;
    });
  return pending;
}

/** Try again after an error (the screen's "Try again"). */
export function retryEntryData(): Promise<EntryDataState> {
  if (state.status === "error" || state.status === "absent") set(LOADING);
  return loadEntryData();
}

/** Test hook: forget the cache. */
export function resetEntryData() {
  pending = null;
  set(LOADING);
}

export function useEntryData(): EntryDataState & { retry: () => void } {
  const [, bump] = useState(0);
  useEffect(() => {
    const fn = () => bump((n) => n + 1);
    subs.add(fn);
    void loadEntryData();
    return () => void subs.delete(fn);
  }, []);
  return { ...state, retry: () => void retryEntryData() };
}
