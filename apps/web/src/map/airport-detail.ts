import { createObservable, useObservableValue } from "../lib/observable.ts";

/*
 * The "Airport detail" switches: each kind of map detail on or off on its own,
 * remembered per device. All on by default. The engine reads them on every style load, so they
 * survive the online/offline style swap and theme changes, and they only flip layer visibility
 * (no data is fetched again). Also: whether the map is close enough for any detail to show, so the
 * map button can stay away where it would do nothing. No MapLibre here: the shell imports this.
 */

/** One switch per kind of detail, in the order the menu lists them. */
export const DETAIL_KINDS = ["tags", "runways", "vor", "ndb", "gates", "ownGate"] as const;
export type DetailKind = (typeof DETAIL_KINDS)[number];
export type DetailPrefs = Readonly<Record<DetailKind, boolean>>;

/** Menu and Settings wording, one place so the two never disagree. */
export const DETAIL_LABELS: Record<DetailKind, { label: string; description: string }> = {
  tags: { label: "Airport codes", description: "A small code tag on every airport." },
  runways: { label: "Runway numbers", description: "At the end of each runway." },
  vor: { label: "VOR beacons", description: "The main radio beacons, with their idents." },
  ndb: { label: "Minor beacons", description: "NDB and TACAN beacons, from closer in." },
  gates: {
    label: "Gate names",
    description: "Gate names at the airport: a count when grouped, each gate close up.",
  },
  ownGate: { label: "Your flight's gate", description: "The gate of the flight you are viewing." },
};

export const ALL_DETAIL_ON: DetailPrefs = {
  tags: true,
  runways: true,
  vor: true,
  ndb: true,
  gates: true,
  ownGate: true,
};

export const DETAIL_KEY = "lf.map.detail";
/** The single on/off switch this replaced ("0" was off); read once so nobody's choice is lost. */
export const AIRPORT_DETAIL_KEY = "lf.map.airportDetail";

type Store = Pick<Storage, "getItem" | "setItem">;

/**
 * The saved choices. Each kind is on unless saved as exactly `false`, so a new kind starts on and
 * junk is harmless. With no new record, an old master "0" turns everything off but the flight's
 * own gate, which the old switch never hid. Storage that is missing or throws means all on.
 */
export function readDetailPrefs(storage: Store | null | undefined): DetailPrefs {
  try {
    const raw = storage?.getItem(DETAIL_KEY);
    if (raw) {
      const saved: unknown = JSON.parse(raw);
      if (saved && typeof saved === "object") {
        const rec = saved as Record<string, unknown>;
        const out = { ...ALL_DETAIL_ON };
        for (const k of DETAIL_KINDS) if (rec[k] === false) out[k] = false;
        return out;
      }
    }
    if (storage?.getItem(AIRPORT_DETAIL_KEY) === "0") {
      return {
        ...ALL_DETAIL_ON,
        tags: false,
        runways: false,
        vor: false,
        ndb: false,
        gates: false,
      };
    }
  } catch {
    // Unreadable storage or a corrupt record: fall through to the default.
  }
  return ALL_DETAIL_ON;
}

/** Save the choices; a storage that throws only means they are not remembered. */
export function writeDetailPrefs(storage: Store | null | undefined, prefs: DetailPrefs): void {
  try {
    storage?.setItem(DETAIL_KEY, JSON.stringify(prefs));
  } catch {
    // Not remembered on this device; the map still follows the switches for this session.
  }
}

/** True when at least one kind is showing (the map button is lit). */
export function anyDetailOn(prefs: DetailPrefs): boolean {
  return DETAIL_KINDS.some((k) => prefs[k]);
}

function localStore(): Store | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

type Listener = () => void;
const state: { prefs: DetailPrefs; inView: boolean } = {
  prefs: readDetailPrefs(localStore()),
  inView: false,
};
const changes = createObservable({ snapshot: true });
const emit = () => changes.emit();

export const getDetailPrefs = (): DetailPrefs => state.prefs;

/** Turn one kind on or off. */
export function setDetailKind(kind: DetailKind, on: boolean) {
  if (state.prefs[kind] === on) return;
  state.prefs = { ...state.prefs, [kind]: on };
  writeDetailPrefs(localStore(), state.prefs);
  emit();
}

/** Every kind on or off at once (the "All airport detail" switch). */
export function setAllDetail(on: boolean) {
  const next = Object.fromEntries(DETAIL_KINDS.map((k) => [k, on])) as Record<DetailKind, boolean>;
  if (DETAIL_KINDS.every((k) => state.prefs[k] === on)) return;
  state.prefs = next;
  writeDetailPrefs(localStore(), state.prefs);
  emit();
}

/** The engine reports whether the map is close enough for any detail; identical values are ignored. */
export function setAirportDetailInView(inView: boolean) {
  if (state.inView === inView) return;
  state.inView = inView;
  emit();
}

export function subscribeAirportDetail(fn: Listener): () => void {
  return changes.subscribe(fn);
}

/** { prefs, inView } for components; re-renders on either change. */
export function useAirportDetail(): { prefs: DetailPrefs; inView: boolean } {
  return useObservableValue(changes, () => ({ prefs: state.prefs, inView: state.inView }));
}
