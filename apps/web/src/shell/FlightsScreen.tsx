import type { FlightView } from "@jetward/core";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { useFriendFlight, useFriendFlights, useFriendFlightsSync } from "../data/friend-flights.ts";
import { useLiveFlight } from "../data/live.ts";
import { selectFlights, selectOnline, useStore } from "../data/store.ts";
import { FlightModals } from "../flights/EditBookingSheet.tsx";
import { FriendAlertSheet } from "../flights/FriendAlertSheet.tsx";
import {
  type FriendView,
  friendKey,
  friendView,
  inTheAir,
  mergeFriendFlights,
} from "../flights/friend-view.ts";
import { inboundInAir } from "../flights/inbound-plane.ts";
import { canFollow } from "../flights/live-model.ts";
import { useNow } from "../lib/hooks.ts";
import { navigate } from "../lib/router.ts";
import { setInboundFocus, setScene, useInboundFocus } from "../map/stage.ts";
import { FlightDetail } from "../pages/FlightDetail.tsx";
import { prefersReducedMotion } from "../ui/layer.ts";
import { DetailNav } from "./DetailNav.tsx";
import { FollowButton } from "./FollowButton.tsx";
import { HOME_PEEK, Home, HomeBell } from "./Home.tsx";
import { HomeSheet } from "./HomeSheet.tsx";
import { AirportDetailButton, MapButtons } from "./MapButtons.tsx";
import { useViewport } from "./viewport.ts";

export interface FlightsScreenProps {
  /** The flight on show (/f/:id), or null for the list. */
  detailId: string | null;
  /** Set when it is a friend's flight (/f/:id/from/:friendId); your own row for it wins. */
  detailFriend?: string | null;
  onAddFlight: () => void;
}

interface Shown {
  key: string;
  detailId: string | null;
}

/** The detail scene's flights: the list with the open flight swapped for its live-merged copy. */
function scenePool(
  flights: readonly FlightView[],
  own: FlightView | undefined,
  friend: FriendView | null,
  open: FlightView | null,
): FlightView[] {
  if (own) return open ? flights.map((f) => (f === own ? open : f)) : [...flights];
  return friend ? [...flights, open ?? friend] : [...flights];
}

/** Old content fades out over this long before the new one fades in. */
const OUT_MS = 120;

/**
 * The list and each flight's detail in one sheet over one map.
 * Opening a flight springs the sheet to the detail's low detent at once and points the map at the
 * route, while the content cross-fades (out 120 ms, in 200 ms); Back runs it in reverse and the
 * list comes back at its detent and scroll position with focus on the row. A deep link or a push
 * tap opens the detail directly, without the fade.
 */
export function FlightsScreen({ detailId, detailFriend = null, onAddFlight }: FlightsScreenProps) {
  const flights = useStore(selectFlights);
  const online = useStore(selectOnline);
  const vp = useViewport();
  useFriendFlightsSync();
  const friendItems = useFriendFlights();
  const now = useNow(30_000);
  const own = detailId ? flights.find((f) => f.id === detailId) : undefined;
  const friendItem = useFriendFlight(
    detailId && !own && detailFriend ? detailFriend : "",
    detailId ?? "",
  );
  const friendDetail = useMemo(() => (friendItem ? friendView(friendItem) : null), [friendItem]);
  // Friends' flights in the air are drawn on the home map like followed ones; the list is
  // only re-sent to the map when that set changes.
  const air = useMemo(
    () => inTheAir(mergeFriendFlights(flights, friendItems, now), now),
    [flights, friendItems, now],
  );
  const airRef = useRef<{ sig: string; list: FriendView[] }>({ sig: "", list: [] });
  const airSig = air.map((f) => `${friendKey(f)}@${f.etag}`).join(",");
  if (airRef.current.sig !== airSig) airRef.current = { sig: airSig, list: air };
  const mapAir = airRef.current.list;
  // The open flight's live position: the loop runs while its sheet is open, and the map is
  // drawn from the flight with the live fixes merged in, the sheet's own copy likewise.
  const detailFlight = detailId ? (own ?? friendDetail ?? null) : null;
  const { flight: liveDetail } = useLiveFlight(detailFlight);
  const inboundFocus = useInboundFocus();
  const followable = liveDetail != null && canFollow(liveDetail, now, inboundFocus);
  // The inbound focus ends when its aircraft is no longer the one in the air (it took off, landed
  // or went stale): the map goes back to the normal fit.
  const inboundOn = liveDetail != null && inboundInAir(liveDetail, now);
  useEffect(() => {
    if (inboundFocus && !inboundOn) setInboundFocus(false);
  }, [inboundFocus, inboundOn]);
  const key = detailId ? `f:${detailId}:${own ? "" : (detailFriend ?? "")}` : "home";
  const [shown, setShown] = useState<Shown>({ key, detailId });
  const [leaving, setLeaving] = useState(false);
  const [entering, setEntering] = useState(false);
  const prevKey = useRef(key);

  // The map follows the route straight away; the camera waits for the sheet to settle.
  useEffect(() => {
    setScene(
      detailId
        ? {
            mode: "detail",
            flights: scenePool(flights, own, friendDetail, liveDetail),
            focus: detailId,
          }
        : {
            mode: "home",
            flights: mapAir.length ? [...flights, ...mapAir] : flights,
            focus: "all",
          },
    );
  }, [detailId, flights, friendDetail, liveDetail, mapAir]);

  useEffect(() => {
    if (prevKey.current === key) return;
    prevKey.current = key;
    setLeaving(true);
    const t = setTimeout(() => {
      setShown({ key, detailId });
      setLeaving(false);
      setEntering(true);
    }, OUT_MS);
    return () => clearTimeout(t);
  }, [key]);

  // A newly shown flight takes focus at its heading, for keyboard and VoiceOver users.
  useLayoutEffect(() => {
    if (!entering || !shown.detailId) return;
    document.getElementById("fd-title")?.focus({ preventScroll: true });
  }, [shown.key, entering]);

  const flight = detailId ? (own ?? friendDetail ?? null) : null;
  const showingDetail = shown.detailId != null;
  const cls = ["sh-content"];
  if (leaving) cls.push("sh-content--out");
  else if (entering) cls.push(prefersReducedMotion() ? "sh-content--fade" : "sh-content--in");

  return (
    <>
      {detailId ? (
        vp.wide ? (
          // Wide: Back and More live in the panel; the map keeps only the Airport detail switch.
          <div class="sh-mapbtns sh-mapbtns--right">
            <FollowButton available={followable} />
            <AirportDetailButton />
          </div>
        ) : (
          <DetailNav flight={flight} online={online} inPanel={false} canFollow={followable} />
        )
      ) : (
        <MapButtons />
      )}
      <HomeSheet
        mode={detailId ? "detail" : "home"}
        label={showingDetail ? (flight?.label ?? "Flight") : "Flights"}
        title={showingDetail ? undefined : "Flights"}
        headerAction={showingDetail ? undefined : <HomeBell />}
        header={
          showingDetail && vp.wide ? (
            <DetailNav flight={flight} online={online} inPanel />
          ) : undefined
        }
        grabLabel={
          showingDetail
            ? "Expand or collapse the flight details"
            : "Expand or collapse the flights list"
        }
        {...(showingDetail ? {} : { peek: HOME_PEEK })}
        {...(detailId ? { onDismiss: () => navigate("/") } : {})}
        lowerable
        contentKey={shown.key}
      >
        <div key={shown.key} class={cls.join(" ")}>
          {shown.detailId ? (
            <FlightDetail id={shown.detailId} friendId={detailFriend} />
          ) : (
            <Home onAddFlight={onAddFlight} />
          )}
        </div>
      </HomeSheet>
      <FlightModals />
      <FriendAlertSheet />
    </>
  );
}
