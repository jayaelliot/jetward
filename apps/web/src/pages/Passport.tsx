import { computePassport } from "@jetward/core";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { usePassports } from "../data/passports.ts";
import { selectFlights, useStore } from "../data/store.ts";
import { useMe, useSettings } from "../lib/me.ts";
import { navigate } from "../lib/router.ts";
import { airport, useAirportsReady } from "../ref/airports.ts";
import { useEntryData } from "../ref/entry-data.ts";
import { Page } from "../shell/Page.tsx";
import { Booklet } from "./passport/Booklet.tsx";
import { Cover } from "./passport/Cover.tsx";
import { noteStamps } from "./passport/fresh-stamps.ts";
import { passportModel } from "./passport/model.ts";
import { rememberPassportScroll, takePassportScroll } from "./passport/scroll-memo.ts";
import { YearShare } from "./passport/YearShare.tsx";
import { whereRow } from "./where/where-row.ts";
import "./Passport.css";

/**
 * The Passport tab: the booklet, computed on the device from the synced flights
 * (core's `computePassport`; followed, cancelled and upcoming flights never count). Until the
 * airport bundle has loaded, and for a holder with no landed flight yet, it shows the closed
 * cover as a still object with one line under it.
 */
export function Passport() {
  const me = useMe();
  const settings = useSettings();
  const flights = useStore(selectFlights);
  const refReady = useAirportsReady();
  const root = useRef<HTMLDivElement>(null);
  // Coming back from the full-screen route map: the scroll position it left from, once.
  const backTo = useRef<number | null>(takePassportScroll());

  const { passports } = usePassports();
  const entryData = useEntryData();
  const where = useMemo(
    () => whereRow(passports, entryData),
    [passports, entryData.status, entryData.matrix],
  );

  const name = me?.firstName ?? "";
  const userId = me?.id ?? null;
  const [, bumpStampView] = useState(0);
  const model = useMemo(() => {
    if (!refReady) return null;
    const data = computePassport(flights, airport, Math.floor(Date.now() / 1000), {
      homeAirport: settings.homeAirport,
    });
    if (data.totals.flights === 0) return null;
    return { data, model: passportModel({ data, name, userId, unit: settings.distance }) };
  }, [flights, refReady, name, userId, settings.distance, settings.homeAirport]);
  const stampCountries = useMemo(
    () => (model ? model.data.stamps.map((s) => s.country) : null),
    [model],
  );

  useEffect(() => {
    if (!stampCountries) return;
    noteStamps(stampCountries, userId);
    bumpStampView((version) => version + 1);
  }, [stampCountries, userId]);

  const hasBooklet = model != null;
  useEffect(() => {
    const top = backTo.current;
    if (top == null || !hasBooklet) return;
    backTo.current = null;
    const scroller = root.current?.closest(".pg");
    // Twice: the booklet's pages are laid out a frame after it mounts.
    requestAnimationFrame(() => requestAnimationFrame(() => scroller?.scrollTo({ top })));
  }, [hasBooklet]);

  const openMap = () => {
    rememberPassportScroll(root.current?.closest(".pg")?.scrollTop ?? 0);
    navigate("/passport/map");
  };

  return (
    <Page title="Passport" titleHidden>
      <div class="pt" ref={root}>
        {model ? (
          <Booklet
            key={userId ?? "anon"}
            model={model.model}
            data={model.data}
            userId={userId}
            where={where}
            onExpandRoutes={openMap}
            footer={
              <YearShare
                model={model.model}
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
    </Page>
  );
}
