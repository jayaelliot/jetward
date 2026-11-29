import type { AlertEntry, FlightView } from "@jetward/core";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { ApiError, api } from "../data/api.ts";
import { useFlightHidden, useFriendFlight, useFriendFlights } from "../data/friend-flights.ts";
import { useSharedWithCount } from "../data/friends.ts";
import { useLiveFlight } from "../data/live.ts";
import { useFlightShareLink } from "../data/share-links.ts";
import {
  getState,
  selectAlerts,
  selectAuth,
  selectFlights,
  selectLastSyncAt,
  selectOnline,
  selectPending,
  useStore,
} from "../data/store.ts";
import { putFlight, syncNow } from "../data/sync.ts";
import { ConnectionRow } from "../flights/ConnectionRow.tsx";
import { checkNowState } from "../flights/check-now.ts";
import { previousLeg } from "../flights/connections.ts";
import { EntryRow } from "../flights/EntryRow.tsx";
import { openEditBooking } from "../flights/flight-actions.ts";
import { friendView, isFriendView } from "../flights/friend-view.ts";
import { InboundCard } from "../flights/InboundCard.tsx";
import { inboundInAir } from "../flights/inbound-plane.ts";
import { LiveCard } from "../flights/LiveCard.tsx";
import { liveCardShown } from "../flights/live-model.ts";
import { NameChip } from "../flights/NameChip.tsx";
import { ProfileCard } from "../flights/ProfileCard.tsx";
import { BoardingPass } from "../flights/pass/BoardingPass.tsx";
import { gateWasFrom, stubPill } from "../flights/pass/pass-model.ts";
import { canShare, sharingLine, visibleToFriends } from "../flights/share-flight.ts";
import { TimesCard } from "../flights/TimesCard.tsx";
import { UpdatesCard } from "../flights/UpdatesCard.tsx";
import { deviceTime } from "../lib/format.ts";
import { useNow } from "../lib/hooks.ts";
import { useTimeCtx } from "../lib/me.ts";
import { navigate } from "../lib/router.ts";
import { showToast } from "../lib/toast.ts";
import { Banner } from "../ui/Banner.tsx";
import { Button } from "../ui/Button.tsx";
import "./FlightDetail.css";

/**
 * Flight detail: the content of the home sheet for one flight. The map behind
 * shows this route only (FlightsScreen sets the scene); Back and More float over the map. Back to
 * front: banners, the pass and its stub, the Live card (in the air), the freshness line with Check
 * now, Times, Updates and the data credit. Kept from the old page: the Check now rules, the
 * update history fetch and the booking edits (now the Edit booking sheet).
 */
export function FlightDetail({ id, friendId = null }: { id: string; friendId?: string | null }) {
  const flights = useStore(selectFlights);
  const lastSyncAt = useStore(selectLastSyncAt);
  const auth = useStore(selectAuth);
  const f = flights.find((x) => x.id === id);
  // Your own row for the flight wins over a friend's.
  if (!f && friendId) return <FriendDetail id={id} friendId={friendId} />;
  if (!f) {
    const waiting = lastSyncAt == null && auth !== "signed_out";
    return waiting ? <DetailSkeleton /> : <NotFound />;
  }
  return <Detail f={f} />;
}

function Detail({ f: stored }: { f: FlightView }) {
  // The live loop runs while this sheet is open; the sheet shows the flight with the live fixes
  // merged in, like the map. The Live card reads `live` from the same hook.
  const { flight: merged, live } = useLiveFlight(stored);
  const f = merged ?? stored;
  const flights = useStore(selectFlights);
  const online = useStore(selectOnline);
  const pending = useStore(selectPending);
  const now = useNow(5_000);
  const ctx = useTimeCtx();
  const history = useHistory(f, online);
  const gateWas = gateWasFrom(f.state.depGate, history.entries ?? []);
  const pill = stubPill(f, now, gateWas != null);
  const prev = useMemo(() => previousLeg(f, flights), [f, flights]);

  return (
    <div class="fd">
      <StatusBanners f={f} />

      <BoardingPass
        f={f}
        now={now}
        ctx={ctx}
        pill={pill}
        gateWas={gateWas}
        pending={pending > 0}
        onEdit={() => openEditBooking(f.id)}
      />

      {liveCardShown(f, now) ? (
        <LiveCard f={f} live={live} />
      ) : inboundInAir(f, now) ? (
        <InboundCard f={f} live={live} ctx={ctx} />
      ) : null}

      {f.manual ? null : <Freshness f={f} now={now} online={online} />}
      <ShareLine f={f} now={now} online={online} />

      <EntryRow f={f} now={now} flights={flights} />
      {prev ? <ConnectionRow prev={prev} ctx={ctx} /> : null}

      <TimesCard f={f} ctx={ctx} />
      <ProfileCard f={f} now={now} ctx={ctx} />
      <UpdatesCard entries={history.entries} partial={history.partial} now={now} />

      {f.manual ? null : (
        <p class="fd-credit t-foot">
          <a href="/data-sources" class="fd-credit__link">
            Flight data: AeroDataBox
          </a>
        </p>
      )}

      <Announcer f={f} pill={pill.text} />
    </div>
  );
}

function StatusBanners({ f }: { f: FlightView }) {
  const st = f.state.status;
  return (
    <>
      {st === "cancelled" ? (
        <Banner tone="bad" title="This flight is cancelled" class="fd-banner">
          <p>Check with the airline about your options.</p>
        </Banner>
      ) : null}
      {st === "diverted" ? (
        <Banner tone="bad" title="Diverted" class="fd-banner">
          <p>
            {f.divertedTo
              ? `This flight was diverted to ${f.divertedTo}.`
              : "This flight was diverted. We don't know where to yet."}
          </p>
        </Banner>
      ) : null}
    </>
  );
}

/* ---- A friend's flight: the same screen, read-only ---- */

function FriendDetail({ id, friendId }: { id: string; friendId: string }) {
  const item = useFriendFlight(friendId, id);
  const online = useStore(selectOnline);
  const f = useMemo(() => (item ? friendView(item) : null), [item]);
  if (item === undefined) {
    // Not in the list and not asked yet: loading, or offline with nothing saved.
    return online ? (
      <DetailSkeleton />
    ) : (
      <div class="fd fd--empty">
        <h1 class="t-title2">Needs a connection</h1>
        <p class="fd-empty-body t-subhead">
          This friend's flight isn't saved on this device. Open it again when you're online.
        </p>
        <Button variant="secondary" onClick={() => navigate("/")}>
          Back to flights
        </Button>
      </div>
    );
  }
  if (!f) return <NotFound />;
  return <FriendBody f={f} name={f.friend.name} />;
}

function FriendBody({ f: stored, name }: { f: FlightView; name: string }) {
  const { flight: merged, live } = useLiveFlight(stored);
  const f = merged ?? stored;
  const now = useNow(5_000);
  const ctx = useTimeCtx();
  const pill = stubPill(f, now, false);
  const when = f.lastCheckedAt ? deviceTime(f.lastCheckedAt) : null;
  // The same friend's flight just before this one, when it connects.
  const theirs = useFriendFlights();
  const friendId = isFriendView(f) ? f.friend.id : null;
  const prev = useMemo(
    () =>
      friendId == null
        ? null
        : previousLeg(f, theirs.filter((i) => i.friendId === friendId).map(friendView)),
    [f, friendId, theirs],
  );
  return (
    <div class="fd">
      <StatusBanners f={f} />
      <p class="fd-friend">
        <NameChip name={name} initial={name.trim().charAt(0).toUpperCase() || "?"} large />
        <span class="t-foot fd-friend__text">{name}'s flight · shared with you</span>
      </p>
      <BoardingPass
        f={f}
        now={now}
        ctx={ctx}
        pill={pill}
        gateWas={null}
        pending={false}
        onEdit={() => {}}
        shared
      />
      {liveCardShown(f, now) ? <LiveCard f={f} live={live} /> : null}
      <p class="fd-fresh t-foot" role="status">
        {when ? `Last checked ${when}` : "Not checked yet"}
      </p>
      {prev ? <ConnectionRow prev={prev} ctx={ctx} /> : null}
      <TimesCard f={f} ctx={ctx} />
      <p class="fd-credit t-foot">
        <a href="/data-sources" class="fd-credit__link">
          Flight data: AeroDataBox
        </a>
      </p>
    </div>
  );
}

/* ---- Freshness line and Check now ---- */

function Freshness({ f, now, online }: { f: FlightView; now: number; online: boolean }) {
  const [busy, setBusy] = useState(false);
  const [retryAt, setRetryAt] = useState<number | null>(null);
  const [blocked, setBlocked] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const state = blocked ? { kind: "too_early" as const } : checkNowState(f, now, online, retryAt);
  // While Check now rests, the line names both times: "Checked 03:29 · Check again from 03:44".
  const resting = !busy && !message && state.kind === "too_soon";
  const when = f.lastCheckedAt ? deviceTime(f.lastCheckedAt) : null;
  const last = when ? `${resting ? "Checked" : "Last checked"} ${when}` : "Not checked yet";

  async function run() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await api<{ ok: boolean; flight?: FlightView }>(
        `/api/flights/${f.id}/check-now`,
        { body: {} },
      );
      if (res.flight) await putFlight(res.flight);
      await syncNow();
      if (res.ok) showToast("Checked just now.");
      else setMessage("The flight data service didn't answer. Try again in a few minutes.");
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.code === "too_soon") {
          const at = Number(err.body.retryAt);
          if (at) setRetryAt(at);
        } else if (err.code === "outside_window") setBlocked(true);
        else if (err.code === "budget_low")
          setMessage("The shared lookup allowance is nearly used up. Automatic checks carry on.");
        else if (err.offline) setMessage("Needs a connection.");
        else setMessage("The flight data service isn't answering. Try again in a few minutes.");
      } else setMessage("Something went wrong. Try again.");
    } finally {
      setBusy(false);
    }
  }

  let tail: preact.ComponentChildren = null;
  if (busy) tail = "Checking…";
  else if (message) tail = message;
  else if (state.kind === "ready") {
    tail = (
      <button type="button" class="fd-check" onClick={() => void run()}>
        Check now
      </button>
    );
  } else if (state.kind === "too_early") tail = "Checking now opens 6 hours before departure.";
  else if (state.kind === "too_soon") tail = `Check again from ${deviceTime(state.until)}`;
  else if (state.kind === "offline") tail = "Check now needs a connection";

  return (
    <p class="fd-fresh t-foot" role="status">
      <span>{last}</span>
      {tail ? (
        <>
          <span aria-hidden="true"> · </span>
          <span>{tail}</span>
        </>
      ) : null}
    </p>
  );
}

/* ---- The share line ---- */

/**
 * One line under the freshness line: "Shared with 3 friends · 1 link on", "Hidden from friends",
 * only "1 link on", or nothing when you have no friends and no link.
 */
function ShareLine({ f, now, online }: { f: FlightView; now: number; online: boolean }) {
  const shareable = canShare(f, now);
  const link = useFlightShareLink(f.id, shareable && online);
  const friendsVisible = visibleToFriends(f, now);
  const hidden = useFlightHidden(f.id, friendsVisible && online);
  const friends = useSharedWithCount(friendsVisible);
  const text = sharingLine({ hidden, friends, link: shareable && link != null, friendsVisible });
  if (!text) return null;
  return <p class={`fd-sharing t-foot${f.manual ? " fd-sharing--solo" : ""}`}>{text}</p>;
}

/* ---- Update history ---- */

interface History {
  entries: AlertEntry[] | null;
  /** Shown from this device's alert log only (offline, or the call failed). */
  partial: boolean;
}

function useHistory(f: FlightView, online: boolean): History {
  const alerts = useStore(selectAlerts);
  const [rows, setRows] = useState<AlertEntry[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!getState().online || f.id.startsWith("tmp-") || f.manual) return;
    let alive = true;
    setFailed(false);
    api<{ history: AlertEntry[] }>(`/api/flights/${f.id}/history`)
      .then((r) => alive && setRows(r.history))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [f.id, f.etag, online]);

  if (rows) return { entries: rows, partial: false };
  if (f.manual) return { entries: [], partial: false };
  // Offline or failed: what this device's alert log holds for the flight.
  if (failed || !online) {
    return { entries: alerts.filter((a) => a.flightId === f.id), partial: true };
  }
  return { entries: null, partial: false };
}

/* ---- Status changes, read out politely (accessibility) ---- */

function Announcer({ f, pill }: { f: FlightView; pill: string }) {
  const [text, setText] = useState("");
  const prev = useRef<{ id: string; pill: string; gate: string | null } | null>(null);
  useEffect(() => {
    const p = prev.current;
    prev.current = { id: f.id, pill, gate: f.state.depGate };
    if (!p || p.id !== f.id) return;
    const said: string[] = [];
    if (p.pill !== pill) said.push(`${f.label}: ${pill}.`);
    if (p.gate !== f.state.depGate && f.state.depGate) {
      said.push(
        p.gate ? `Gate ${f.state.depGate}, changed from ${p.gate}.` : `Gate ${f.state.depGate}.`,
      );
    }
    if (said.length) setText(said.join(" "));
  }, [f.id, f.label, pill, f.state.depGate]);
  return (
    <p class="vh" aria-live="polite">
      {text}
    </p>
  );
}

/* ---- Loading and not found ---- */

function DetailSkeleton() {
  return (
    <div class="fd" aria-busy="true">
      <h1 class="vh">Loading flight</h1>
      <div class="fd-skel" aria-hidden="true">
        <div class="fd-skel__head">
          <span class="fd-skel__bar fd-skel__bar--a" />
          <span class="fd-skel__bar fd-skel__bar--b" />
        </div>
        <div class="fd-skel__codes">
          <span class="fd-skel__code" />
          <span class="fd-skel__code" />
        </div>
        <span class="fd-skel__bar fd-skel__bar--times" />
      </div>
    </div>
  );
}

function NotFound() {
  return (
    <div class="fd fd--empty">
      <h1 class="t-title2">Flight not found</h1>
      <p class="fd-empty-body t-subhead">
        It may have been removed, or it belongs to someone else's list.
      </p>
      <Button variant="secondary" onClick={() => navigate("/")}>
        Back to flights
      </Button>
    </div>
  );
}
