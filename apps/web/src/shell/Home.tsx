import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { useFriendFlights } from "../data/friend-flights.ts";
import { type PushStatus, pushStatus } from "../data/push.ts";
import {
  selectAuth,
  selectError,
  selectFlights,
  selectLastSyncAt,
  selectOnline,
  selectPending,
  selectSyncing,
  useStore,
} from "../data/store.ts";
import { syncNow } from "../data/sync.ts";
import { FlightList } from "../flights/FlightList.tsx";
import { mergeFriendFlights } from "../flights/friend-view.ts";
import { deviceTime } from "../lib/format.ts";
import { useNow } from "../lib/hooks.ts";
import { useSettings, useTimeCtx } from "../lib/me.ts";
import { openPushPrompt, usePushVersion } from "../lib/ui.ts";
import { Banner } from "../ui/Banner.tsx";
import { IconBell, IconCloudOff, IconRefreshCw, IconTriangleAlert } from "../ui/icons.tsx";
import "../ui/Disc.css";
import "./Home.css";

export interface HomeProps {
  onAddFlight: () => void;
}

/* The row the user opened last, so focus can go back to it on return. */
let lastOpened: string | null = null;

/** The selector for what the home low detent must show (HomeSheet `peek`). */
export const HOME_PEEK = ".fl-item, .fl-row--skeleton, .fl-empty, .fl-none";

/** The alert-log bell in the home header. */
export function HomeBell() {
  return (
    <a href="/alerts" class="sh-bell" aria-label="Alert log">
      <span class="ui-disc sh-bell__disc">
        <IconBell size={18} />
      </span>
    </a>
  );
}

/**
 * Home, map first: the sheet's content under "Flights": the status line, banners
 * and the list. FlightsScreen puts it in the sheet and hands the flights to the map stage, which
 * draws the next 30 days of routes and frames them above the sheet.
 */
export function Home({ onAddFlight }: HomeProps) {
  const flights = useStore(selectFlights);
  const lastSyncAt = useStore(selectLastSyncAt);
  const online = useStore(selectOnline);
  const auth = useStore(selectAuth);
  const now = useNow(15_000);
  const ctx = useTimeCtx();

  // Remember which row opened, so focus can go back to it.
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const onClick = (e: MouseEvent) => {
      const id = (e.target as Element).closest<HTMLElement>(".fl-row")?.dataset.flight;
      if (id) lastOpened = id;
    };
    el.addEventListener("click", onClick);
    return () => el.removeEventListener("click", onClick);
  }, []);

  // Back from a flight: focus returns to its row.
  useLayoutEffect(() => {
    if (!lastOpened) return;
    const row = document.querySelector<HTMLElement>(
      `.fl-row[data-flight="${CSS.escape(lastOpened)}"]`,
    );
    lastOpened = null;
    if (!row) return;
    // Marked so the sheet doesn't open itself for this focus (HomeSheet onFocusIn).
    row.dataset.restoring = "";
    row.focus({ preventScroll: true });
    delete row.dataset.restoring;
  }, []);

  const friendItems = useFriendFlights();
  const friendFlights = useMemo(
    () => mergeFriendFlights(flights, friendItems, now),
    [flights, friendItems, now],
  );
  const loading =
    flights.length === 0 &&
    friendFlights.length === 0 &&
    lastSyncAt == null &&
    online &&
    auth !== "signed_out";

  return (
    <div class="sh-home" ref={listRef}>
      <StatusLine />
      <HomeBanners />
      <FlightList
        flights={flights}
        friendFlights={friendFlights}
        now={now}
        ctx={ctx}
        loading={loading}
        onAddFlight={onAddFlight}
      />
    </div>
  );
}

/** The status line under the title. It is a button: there is no pull-to-refresh. */
function StatusLine() {
  const lastSyncAt = useStore(selectLastSyncAt);
  const syncing = useStore(selectSyncing);
  const online = useStore(selectOnline);
  const error = useStore(selectError);
  const pending = useStore(selectPending);
  const at = lastSyncAt ? deviceTime(lastSyncAt / 1000) : null;
  let icon: preact.ComponentChildren = null;
  let text: string;
  let warn = false;
  if (syncing) {
    icon = <IconRefreshCw size={13} class="spin" />;
    text = "Updating…";
  } else if (!online) {
    icon = <IconCloudOff size={13} />;
    text = at ? `Offline · as of ${at}` : "Offline";
  } else if (error) {
    icon = <IconTriangleAlert size={13} />;
    text = "Couldn't refresh · showing saved flights";
    warn = true;
  } else {
    text = at ? `Updated ${at}` : "Not updated yet";
  }
  if (pending > 0) text += ` · ${pending === 1 ? "1 edit" : `${pending} edits`} waiting`;
  return (
    <p class="sh-status">
      <button
        type="button"
        class={warn ? "sh-status__btn sh-status__btn--warn t-foot" : "sh-status__btn t-foot"}
        onClick={() => void syncNow()}
        disabled={syncing}
        aria-label={`${text}. Refresh`}
      >
        {icon ? <span class="sh-status__icon">{icon}</span> : null}
        <span>{text}</span>
      </button>
    </p>
  );
}

/** Banners on home: "Alerts may be off" with its four variants. */
function HomeBanners() {
  const flights = useStore(selectFlights);
  const auth = useStore(selectAuth);
  const settings = useSettings();
  const version = usePushVersion();
  const [push, setPush] = useState<PushStatus | null>(null);

  useEffect(() => {
    let alive = true;
    const check = () => void pushStatus().then((p) => alive && setPush(p));
    check();
    document.addEventListener("visibilitychange", check);
    return () => {
      alive = false;
      document.removeEventListener("visibilitychange", check);
    };
  }, [version, auth]);

  const tracked = flights.some((f) => !f.manual);
  if (!tracked || settings.pushPromptDismissed || !push || push === "on") return null;
  if (auth !== "signed_in") return null;

  const body =
    push === "needs_install"
      ? "On iPhone and iPad they need the Home Screen app."
      : push === "denied"
        ? "Notifications are blocked for this app in system settings."
        : push === "unsupported"
          ? "This browser can't receive them."
          : "Turn them on to hear about delays, gate changes and landings.";
  const canTurnOn = push === "default" || push === "off";
  return (
    <Banner
      tone="warn"
      title="Alerts may be off"
      action={canTurnOn ? { label: "Turn on", onClick: openPushPrompt } : undefined}
    >
      <p>{body}</p>
    </Banner>
  );
}
