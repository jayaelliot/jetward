import { computePassport } from "@jetward/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { selectFlights, useStore } from "../../data/store.ts";
import { useMe, useSettings } from "../../lib/me.ts";
import { navigate } from "../../lib/router.ts";
import { routeKey } from "../../map/passport-layers.ts";
import { flyToCountry, refitStage, type StageFrame, setPassportPreview } from "../../map/stage.ts";
import { airport, useAirportsReady } from "../../ref/airports.ts";
import { MapProjectionButton } from "../../shell/MapProjectionButton.tsx";
import { MapStyleButton } from "../../shell/MapStyleButton.tsx";
import { panelWidth, useViewport } from "../../shell/viewport.ts";
import { Button } from "../../ui/Button.tsx";
import { CountrySheet } from "../../ui/CountrySheet.tsx";
import { GlassButton } from "../../ui/GlassButton.tsx";
import { Chips } from "../where/Chips.tsx";
import { EntryList } from "../where/EntryList.tsx";
import { useVisaMap } from "../where/use-visa-map.ts";
import { withLine } from "../where/where-text.ts";
import { Booklet } from "./Booklet.tsx";
import { Cover } from "./Cover.tsx";
import { type DesktopView, desktopPassportHref, parseView } from "./desktop-url.ts";
import { noteStamps } from "./fresh-stamps.ts";
import { InfoCard } from "./InfoCard.tsx";
import { passportModel } from "./model.ts";
import type { RankInteraction } from "./pages/TopListsPage.tsx";
import { statsOf } from "./stats-model.ts";
import { useRouteMap } from "./use-route-map.ts";
import { YearShare } from "./YearShare.tsx";
import { yearAfterToggle } from "./year-sync.ts";
import "./PassportDesktop.css";
import "../PassportMap.css";
import "../where/Where.css";

/** The least room the camera keeps clear below the map: the stats strip's usual height. */
const MIN_RESERVE = 96;

const VIEWS: readonly { view: DesktopView; label: string }[] = [
  { view: "routes", label: "Routes" },
  { view: "visa", label: "Visa" },
];

export function PassportDesktop() {
  const me = useMe();
  const settings = useSettings();
  const flights = useStore(selectFlights);
  const refReady = useAirportsReady();
  const vp = useViewport();
  const { width, height, safeTop, safeBottom } = vp;
  // The stats strip's real height, last measured. It is kept while the selection or empty card
  // shows, so a click never changes the reserve and never refits the camera.
  const [stripH, setStripH] = useState(0);
  const stripObserver = useRef<ResizeObserver | null>(null);
  const statsRef = useCallback((element: HTMLElement | null) => {
    stripObserver.current?.disconnect();
    stripObserver.current = null;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      setStripH(Math.ceil(element.getBoundingClientRect().height));
    });
    observer.observe(element);
    stripObserver.current = observer;
  }, []);
  useEffect(() => () => stripObserver.current?.disconnect(), []);
  const reserve = Math.max(MIN_RESERVE, stripH);
  const [view, setViewState] = useState<DesktopView>(() => parseView(location.search));
  const [listPanel, setListPanel] = useState(false);
  // The top-centre chrome's bottom edge, last measured (the Visa legend can wrap to two rows). It
  // is not updated while the list panel is open: the chips then sit in the panel, and opening it
  // must never move the map.
  const [topBottom, setTopBottom] = useState(0);
  const listPanelRef = useRef(false);
  listPanelRef.current = listPanel;
  const topObserver = useRef<ResizeObserver | null>(null);
  const topRef = useCallback((element: HTMLElement | null) => {
    topObserver.current?.disconnect();
    topObserver.current = null;
    if (!element || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      if (listPanelRef.current) return;
      setTopBottom(Math.ceil(element.getBoundingClientRect().bottom));
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    topObserver.current = observer;
    measure();
  }, []);
  useEffect(() => () => topObserver.current?.disconnect(), []);
  const frame: StageFrame = {
    safeTop,
    sheetTop: height - safeBottom - 12 - reserve,
    settled: "low",
    wide: true,
    panelWidth: panelWidth(width),
    desktop: true,
    desktopTop: Math.max(safeTop + 96, topBottom > 0 ? topBottom + 8 : 0),
  };
  const inRoutes = view === "routes";
  const routeMap = useRouteMap(frame, (year) => desktopPassportHref(view, year), inRoutes);
  const visa = useVisaMap({ frame, active: !inRoutes });

  /** Routes | Visa: keeps the year, clears both selections and the list panel. */
  function setView(next: DesktopView) {
    if (next === view) return;
    setViewState(next);
    routeMap.setSel(null);
    routeMap.setListOpen(false);
    visa.clearPick();
    setListPanel(false);
    navigate(desktopPassportHref(next, routeMap.year));
  }
  // A hover preview lives only in Routes view: leaving it, or leaving the screen, clears it.
  useEffect(() => {
    if (!inRoutes) setPassportPreview(null);
    return () => setPassportPreview(null);
  }, [inRoutes]);
  const rankInteraction: RankInteraction = {
    target: (listId, key) => {
      const scene = inRoutes ? routeMap.content?.scene : undefined;
      if (!scene) return null;
      if (listId === "top-routes") {
        return scene.routes.some((route) => routeKey(route) === key)
          ? { kind: "route", key }
          : null;
      }
      if (listId === "top-airports") {
        return scene.airports.some((apt) => apt.iata === key)
          ? { kind: "airport", iata: key }
          : null;
      }
      return null;
    },
    onPreview: (sel) => setPassportPreview(inRoutes ? sel : null),
    onPin: (sel) => {
      setPassportPreview(null);
      routeMap.setSel(sel);
    },
  };
  const name = me?.firstName ?? "";
  const userId = me?.id ?? null;
  const [, bumpStampView] = useState(0);
  const passport = useMemo(() => {
    if (!refReady) return null;
    const data = computePassport(flights, airport, Math.floor(Date.now() / 1000), {
      homeAirport: settings.homeAirport,
    });
    if (data.totals.flights === 0) return null;
    return { data, model: passportModel({ data, name, userId, unit: settings.distance }) };
  }, [flights, refReady, name, userId, settings.distance, settings.homeAirport]);
  const stampCountries = useMemo(
    () => passport?.data.stamps.map((stamp) => stamp.country) ?? null,
    [passport],
  );
  useEffect(() => {
    if (!stampCountries) return;
    noteStamps(stampCountries, userId);
    bumpStampView((version) => version + 1);
  }, [stampCountries, userId]);

  const normalized = desktopPassportHref(view, routeMap.year);
  useEffect(() => {
    if (!routeMap.ready || !routeMap.lifetime) return;
    const search = location.search;
    const expected = normalized.slice("/passport".length);
    if (search !== expected) navigate(`/passport${expected}`);
  }, [routeMap.ready, routeMap.lifetime, routeMap.year, normalized]);

  const chipRefs = useRef<(HTMLButtonElement | null)[]>([]);
  useEffect(() => {
    const index = routeMap.chips.findIndex((chip) => chip.year === routeMap.year);
    chipRefs.current[index]?.scrollIntoView({ inline: "center", block: "nearest" });
  }, [routeMap.year, routeMap.chips.length]);

  function onChipKey(event: KeyboardEvent) {
    const index = routeMap.chips.findIndex((chip) => chip.year === routeMap.year);
    const step =
      event.key === "ArrowRight" || event.key === "ArrowDown"
        ? 1
        : event.key === "ArrowLeft" || event.key === "ArrowUp"
          ? -1
          : 0;
    if (!step) return;
    event.preventDefault();
    const next = (index + step + routeMap.chips.length) % routeMap.chips.length;
    routeMap.pickYear(routeMap.chips[next]?.year ?? null);
    queueMicrotask(() => chipRefs.current[next]?.focus());
  }

  useEffect(() => {
    // Capture phase, one layer per press: the country sheet, then the list panel, then the
    // Routes selection, then (not here) the booklet's own bubble-phase Escape. Stopping the event
    // also keeps the sheet's own handler from running, so the sheet is closed here.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (visa.open) visa.setOpen(false);
      else if (listPanel) setListPanel(false);
      else if (inRoutes && routeMap.sel) routeMap.setSel(null);
      else return;
      event.stopPropagation();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [visa.open, listPanel, inRoutes, routeMap.sel]);

  const stats = routeMap.content ? statsOf(routeMap.content.data, settings.distance) : [];
  const isEmpty =
    routeMap.content != null && routeMap.content.data.totals.flights === 0 && routeMap.sel == null;
  const hasSelection = routeMap.sel != null;

  return (
    <>
      <aside class="pd-panel sh-sheet sh-sheet--wide sh-sheet--home" aria-label="Passport">
        <div class="sh-sheet__body pd-panel__body">
          <div class="pt pt--desktop">
            {passport ? (
              <Booklet
                key={userId ?? "anon"}
                model={passport.model}
                data={passport.data}
                userId={userId}
                desktop
                onYearToggle={(year, open) =>
                  routeMap.pickYear(yearAfterToggle(routeMap.year, year, open))
                }
                onFlyTo={flyToCountry}
                rankInteraction={rankInteraction}
                footer={
                  <YearShare
                    model={passport.model}
                    flights={flights}
                    name={name}
                    homeAirport={settings.homeAirport}
                  />
                }
              />
            ) : (
              <>
                <Cover name={name} />
                {refReady ? (
                  <p class="pt-line t-subhead">
                    Your passport fills in as you fly. It opens after your first landing.
                  </p>
                ) : null}
              </>
            )}
          </div>
        </div>
      </aside>
      <section class="pd" aria-label={inRoutes ? routeMap.label : "World map, entry rules"}>
        <div class={inRoutes ? "pd-top-centre" : "pd-top-centre pd-top-centre--visa"} ref={topRef}>
          <ViewSwitch view={view} onView={setView} />
          {inRoutes ? (
            <div
              class="pd-chips ui-glass"
              role="radiogroup"
              aria-label="Year"
              onKeyDown={onChipKey}
            >
              {routeMap.chips.map((chip, index) => {
                const selected = chip.year === routeMap.year;
                return (
                  // biome-ignore lint/a11y/useSemanticElements: the year picker is a roving radio group
                  <button
                    key={chip.label}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    tabIndex={selected ? 0 : -1}
                    class={selected ? "pd-chip pd-chip--on tnum" : "pd-chip tnum"}
                    ref={(element) => {
                      chipRefs.current[index] = element;
                    }}
                    onClick={() => routeMap.pickYear(chip.year)}
                  >
                    {chip.label}
                  </button>
                );
              })}
            </div>
          ) : visa.model && !listPanel ? (
            <div class="pd-visabar">
              <Chips chips={visa.model.chips} filter={visa.filter} onFilter={visa.setFilter} />
            </div>
          ) : null}
        </div>
        <div class="pd-mapstyle">
          {inRoutes ? (
            <>
              <MapProjectionButton />
              <MapStyleButton />
            </>
          ) : visa.model ? (
            <>
              <MapProjectionButton />
              <GlassButton
                overMap
                label="List of countries"
                icon={<ListGlyph />}
                aria-expanded={listPanel}
                aria-controls="pd-list"
                onClick={() => setListPanel((open) => !open)}
              />
            </>
          ) : null}
        </div>
        <div class="pd-slot">
          {inRoutes ? (
            hasSelection || isEmpty || !routeMap.content ? (
              <InfoCard
                card={routeMap.card}
                listOpen={false}
                rows={routeMap.rows}
                onCloseList={() => {}}
                onDeselect={() => routeMap.setSel(null)}
                onList={() => {}}
                onPickRoute={(key) => routeMap.setSel({ kind: "route", key })}
              />
            ) : (
              <dl class="pd-stats" aria-label="Stats" aria-live="polite" ref={statsRef}>
                {stats.map((stat) => (
                  <div class="pd-stat" key={stat.label}>
                    <dt class="pd-stat__label t-caps">{stat.label}</dt>
                    <dd class="pd-stat__reading">
                      <span class="pd-stat__value tnum" aria-hidden="true">
                        {stat.value}
                        {stat.suffix ? <small>{stat.suffix}</small> : null}
                      </span>
                      <span class="vh">{stat.spoken}</span>
                    </dd>
                  </div>
                ))}
              </dl>
            )
          ) : visa.nothing ? (
            <div class="pd-note">
              <p class="t-subhead">Add a passport to see where you can go.</p>
              <Button variant="plain" onClick={() => navigate("/settings/passports")}>
                Add a passport
              </Button>
            </div>
          ) : null}
        </div>
        {inRoutes || !listPanel ? (
          <div class="pd-reset">
            <GlassButton overMap label="Reset view" icon={<LocateGlyph />} onClick={refitStage} />
          </div>
        ) : null}
        {!inRoutes && listPanel && visa.model ? (
          <aside id="pd-list" class="pd-list" aria-label="List of countries">
            <p class="t-foot pd-list__with">{withLine(visa.mine)}</p>
            <EntryList
              map={visa.model.map}
              via={visa.model.via}
              filter={visa.filter}
              chips={
                <Chips chips={visa.model.chips} filter={visa.filter} onFilter={visa.setFilter} />
              }
              onPick={visa.pick}
            />
          </aside>
        ) : null}
      </section>
      {visa.matrix ? (
        <CountrySheet
          open={visa.open}
          code={visa.picked}
          passports={visa.mine}
          matrix={visa.matrix}
          onClose={() => visa.setOpen(false)}
        />
      ) : null}
    </>
  );
}

/** The Routes | Visa switch: one glass capsule, two radios, any arrow key moves. */
function ViewSwitch({ view, onView }: { view: DesktopView; onView: (view: DesktopView) => void }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  function onKey(event: KeyboardEvent) {
    if (!event.key.startsWith("Arrow")) return;
    event.preventDefault();
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : -1;
    const index = VIEWS.findIndex((item) => item.view === view);
    const next = (index + step + VIEWS.length) % VIEWS.length;
    onView(VIEWS[next]?.view ?? "routes");
    queueMicrotask(() => refs.current[next]?.focus());
  }
  return (
    <div
      class="pd-chips pd-switch ui-glass"
      role="radiogroup"
      aria-label="Passport map"
      onKeyDown={onKey}
    >
      {VIEWS.map((item, index) => {
        const selected = item.view === view;
        return (
          // biome-ignore lint/a11y/useSemanticElements: the switch is a roving radio group
          <button
            key={item.view}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={selected ? 0 : -1}
            class={selected ? "pd-chip pd-chip--on" : "pd-chip"}
            ref={(element) => {
              refs.current[index] = element;
            }}
            onClick={() => onView(item.view)}
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}

/** Lucide "list", drawn locally. */
function ListGlyph() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <line x1="3" x2="3.01" y1="6" y2="6" />
      <line x1="3" x2="3.01" y1="12" y2="12" />
      <line x1="3" x2="3.01" y1="18" y2="18" />
      <line x1="8" x2="21" y1="6" y2="6" />
      <line x1="8" x2="21" y1="12" y2="12" />
      <line x1="8" x2="21" y1="18" y2="18" />
    </svg>
  );
}

function LocateGlyph() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <line x1="2" x2="5" y1="12" y2="12" />
      <line x1="19" x2="22" y1="12" y2="12" />
      <line x1="12" x2="12" y1="2" y2="5" />
      <line x1="12" x2="12" y1="19" y2="22" />
      <circle cx="12" cy="12" r="7" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}
