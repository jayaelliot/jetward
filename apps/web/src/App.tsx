import { useEffect, useState } from "preact/hooks";
import { pushStatus } from "./data/push.ts";
import {
  selectAuth,
  selectFlights,
  selectLastSyncAt,
  selectOnline,
  useStore,
} from "./data/store.ts";
import { AddFlightSheet } from "./flights/AddFlightSheet.tsx";
import { getCachedMe, settingsOf, useMe } from "./lib/me.ts";
import { navigate, usePath } from "./lib/router.ts";
import { matchRoute, tabFor } from "./lib/routes.ts";
import { closePushPrompt, openPushPrompt, usePushPromptOpen } from "./lib/ui.ts";
import { MapStage } from "./map/MapStage.tsx";
import { AddEmail } from "./pages/AddEmail.tsx";
import { AdminFrame, AdminPage } from "./pages/Admin.tsx";
import { NotOwner } from "./pages/admin/NotOwner.tsx";
import { DataSources } from "./pages/DataSources.tsx";
import { Invite } from "./pages/Invite.tsx";
import { Passport } from "./pages/Passport.tsx";
import { PassportMap } from "./pages/PassportMap.tsx";
import { PassportDesktop } from "./pages/passport/PassportDesktop.tsx";
import { Settings } from "./pages/Settings.tsx";
import { Welcome } from "./pages/Welcome.tsx";
import { VisaMap } from "./pages/where/VisaMap.tsx";
import { WhereCanIGo } from "./pages/where/WhereCanIGo.tsx";
import { AlertsScreen } from "./shell/AlertsScreen.tsx";
import { AppFrame } from "./shell/AppFrame.tsx";
import { AuthWait } from "./shell/AuthFrame.tsx";
import { FlightsScreen } from "./shell/FlightsScreen.tsx";
import { Page } from "./shell/Page.tsx";
import { PushPromptSheet } from "./shell/PushPromptSheet.tsx";
import { useViewport } from "./shell/viewport.ts";
import { IconMark } from "./ui/icons.tsx";

const TITLES: Record<string, string> = {
  flights: "Flights",
  alerts: "Alerts",
  admin: "Admin",
  "data-sources": "Data sources",
  settings: "Settings",
  "settings-section": "Settings",
  "settings-friend": "Friend",
  passport: "Passport",
  "passport-map": "Route map",
  where: "Where can I go",
  "where-map": "Where can I go, map",
  flight: "Flight",
};

export function App() {
  const path = usePath();
  const route = matchRoute(path);
  const vp = useViewport();
  const auth = useStore(selectAuth);
  const lastSyncAt = useStore(selectLastSyncAt);
  const flights = useStore(selectFlights);
  const online = useStore(selectOnline);
  const me = useMe();
  const pushOpen = usePushPromptOpen();
  const [sheetOpen, setSheetOpen] = useState(false);
  const isHome = route.name === "flights";
  const detailId = route.name === "flight" ? route.id : null;
  const detailFriend = route.name === "flight" ? (route.friendId ?? null) : null;
  const isPassportMap = route.name === "passport-map";
  const isVisaMap = route.name === "where-map";
  const isDesktopPassport = route.name === "passport" && vp.desktop;
  // On the map: the list, a flight, the alert log (one sheet over one map), the
  // Passport's full-screen route map, or the full-screen Where-can-I-go map.
  const onMap =
    isHome ||
    detailId != null ||
    route.name === "alerts" ||
    isPassportMap ||
    isVisaMap ||
    isDesktopPassport;
  // The shared map loads the first time it shows, then stays alive behind every page.
  const [mapWanted, setMapWanted] = useState(onMap);
  if (onMap && !mapWanted) setMapWanted(true);

  useEffect(() => {
    const t = TITLES[route.name];
    document.title = t ? `${t} · Jetward` : "Jetward";
  }, [route.name]);

  useEffect(() => {
    if (route.name === "redirect") navigate(route.to);
  }, [route]);
  useEffect(() => {
    if (route.name !== "passport-map" || !vp.desktop) return;
    const year = new URLSearchParams(location.search).get("year");
    navigate(
      year ? `/passport?view=routes&year=${encodeURIComponent(year)}` : "/passport?view=routes",
    );
  }, [route, vp.desktop]);
  useEffect(() => {
    if ((route.name !== "where" && route.name !== "where-map") || !vp.desktop) return;
    navigate("/passport?view=visa");
  }, [route, vp.desktop]);

  /** After an add, offer alerts once, in plain words, before the system prompt. */
  function onTrackedAdded(wasFirst: boolean) {
    void pushStatus().then((st) => {
      if (settingsOf(getCachedMe()).pushPromptDismissed) return;
      if (st === "default" || (st === "needs_install" && wasFirst)) openPushPrompt();
    });
  }

  if (route.name === "invite") return <Invite token={route.token} />;
  if (auth === "signed_out") return <Welcome />;
  // Signed in, but the server says this account has no email yet: ask before anything else.
  // Strictly null: a copy cached before this field existed has none, and says nothing either way.
  if (me && me.email === null) return <AddEmail />;
  if (route.name === "redirect") return null;

  const addFlight = () => setSheetOpen(true);
  const modals = (
    <>
      <AddFlightSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        onTrackedAdded={onTrackedAdded}
      />
      <PushPromptSheet open={pushOpen} onClose={closePushPrompt} />
    </>
  );

  // First paint on a cold start of a page without skeletons (the map screens show their own):
  // wait for the first answer rather than flashing empty settings.
  if (!onMap && auth === "unknown" && lastSyncAt == null && flights.length === 0 && online && !me) {
    return (
      <AuthWait>
        <IconMark size={56} class="au-mark" />
        <p class="t-subhead">Loading…</p>
      </AuthWait>
    );
  }

  function screen() {
    if (isHome || detailId) {
      return (
        <FlightsScreen detailId={detailId} detailFriend={detailFriend} onAddFlight={addFlight} />
      );
    }
    switch (route.name) {
      case "alerts":
        return <AlertsScreen />;
      case "data-sources":
        return <DataSources />;
      case "passport":
        return isDesktopPassport ? <PassportDesktop /> : <Passport />;
      case "passport-map":
        return vp.desktop ? null : <PassportMap />;
      case "where":
        return vp.desktop ? null : <WhereCanIGo />;
      case "where-map":
        return vp.desktop ? null : <VisaMap />;
      case "settings":
        return <Settings />;
      case "settings-section":
        return <Settings section={route.section} />;
      case "settings-friend":
        return <Settings friendId={route.id} />;
      case "admin":
        return me && me.role !== "owner" ? (
          <AdminFrame>
            <NotOwner />
          </AdminFrame>
        ) : (
          <AdminPage />
        );
      default:
        return (
          <Page title="Page not found">
            <a href="/" class="ui-btn ui-btn--secondary">
              Back to Flights
            </a>
          </Page>
        );
    }
  }

  // Everything renders in the one frame: the map behind (hidden on tab pages), the
  // sheet or page, the tab bar with the add button, and the toasts.
  return (
    <>
      {mapWanted ? <MapStage visible={onMap} /> : null}
      <AppFrame
        tab={tabFor(route)}
        chrome={
          isDesktopPassport
            ? "home"
            : detailId
              ? "detail"
              : isPassportMap || isVisaMap
                ? "map-page"
                : onMap
                  ? "home"
                  : "page"
        }
        onAddFlight={addFlight}
      >
        {screen()}
      </AppFrame>
      {modals}
    </>
  );
}
