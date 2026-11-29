import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { selectFlights, selectLastSyncAt, selectOnline, useStore } from "../../data/store.ts";
import { useSettings } from "../../lib/me.ts";
import { navigate } from "../../lib/router.ts";
import type { PassportSelection } from "../../map/passport-layers.ts";
import { EMPTY_PASSPORT } from "../../map/passport-layers.ts";
import {
  clearStageFrame,
  onPassportPick,
  type StageFrame,
  setPassportSelection,
  setPassportView,
  setScene,
} from "../../map/stage.ts";
import { airport, useAirportsReady } from "../../ref/airports.ts";
import {
  chipList,
  chipYears,
  type InfoCard,
  infoCard,
  lifetimeData,
  type MapContent,
  mapContent,
  parseYear,
  regionLabel,
  routeRows,
} from "./map-model.ts";

const NO_FLIGHTS: never[] = [];

/** Shared route/year/selection state for the phone and desktop Passport maps. */
export function useRouteMap(
  frame: StageFrame,
  hrefForYear: (year: number | null) => string,
  /** False while the desktop Passport shows its Visa view: the hook then leaves the stage scene alone. */
  enabled = true,
) {
  const settings = useSettings();
  const flights = useStore(selectFlights);
  const lastSyncAt = useStore(selectLastSyncAt);
  const online = useStore(selectOnline);
  const refReady = useAirportsReady();
  const [wantedYear, setWantedYear] = useState<number | null>(() => parseYear(location.search));
  const [sel, setSel] = useState<PassportSelection>(null);
  const [listOpen, setListOpen] = useState(false);
  const latest = useRef(flights);
  latest.current = flights;

  const lifetime = useMemo(
    () =>
      refReady
        ? lifetimeData(flights, airport, Math.floor(Date.now() / 1000), settings.homeAirport)
        : null,
    [flights, refReady, settings.homeAirport],
  );
  const years = useMemo(() => (lifetime ? chipYears(lifetime) : []), [lifetime]);
  const year = wantedYear != null && years.includes(wantedYear) ? wantedYear : null;
  const cache = useMemo(() => new Map<number | "all", MapContent>(), [lifetime]);
  const content = useMemo(() => {
    if (!lifetime) return null;
    const key = year ?? "all";
    let value = cache.get(key);
    if (!value) {
      value = mapContent(flights, year, airport, Math.floor(Date.now() / 1000), lifetime);
      cache.set(key, value);
    }
    return value;
  }, [lifetime, year, cache, flights]);

  useEffect(() => {
    if (!enabled) return;
    setPassportView(
      {
        mode: "passport",
        flights: NO_FLIGHTS,
        focus: "all",
        passport: content?.scene ?? EMPTY_PASSPORT,
      },
      frame,
    );
  }, [
    enabled,
    content?.scene,
    frame.safeTop,
    frame.sheetTop,
    frame.settled,
    frame.wide,
    frame.panelWidth,
    frame.desktop,
    frame.desktopTop,
  ]);

  useEffect(
    () => () => {
      setPassportSelection(null);
      clearStageFrame();
      setScene({ mode: "home", flights: latest.current, focus: "all" });
    },
    [],
  );
  useEffect(() => onPassportPick((selection) => setSel(selection)), []);
  useEffect(() => setPassportSelection(sel), [sel]);

  function pickYear(next: number | null) {
    if (next === year) return;
    setWantedYear(next);
    setSel(null);
    setListOpen(false);
    navigate(hrefForYear(next));
  }

  const chips = chipList(years);
  const card: InfoCard | null = content ? infoCard(sel, content, settings.distance, airport) : null;
  const rows = content ? routeRows(content.data.routes) : [];
  const routeCount = content?.scene.routes.length ?? 0;
  const airportCount = content?.scene.airports.length ?? 0;

  return {
    settings,
    ready: flights.length > 0 || lastSyncAt != null || !online,
    refReady,
    lifetime,
    years,
    year,
    content,
    sel,
    setSel,
    listOpen,
    setListOpen,
    chips,
    pickYear,
    card,
    rows,
    routeCount,
    airportCount,
    label: regionLabel(routeCount, airportCount),
  };
}
