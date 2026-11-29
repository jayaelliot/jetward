import type { FlightView } from "@jetward/core";
import { useState } from "preact/hooks";
import { useFlightHidden } from "../data/friend-flights.ts";
import { useFlightShareLink } from "../data/share-links.ts";
import { levelValue, openFriendAlerts } from "../flights/FriendAlertSheet.tsx";
import {
  askRemove,
  followFriendFlight,
  openEditBooking,
  setFlightRole,
} from "../flights/flight-actions.ts";
import { type FriendView, isFriendView } from "../flights/friend-view.ts";
import {
  canShare,
  copyShareLink,
  setHiddenFromFriends,
  shareFlight,
  turnOffFlightLink,
  visibleToFriends,
} from "../flights/share-flight.ts";
import { navigate } from "../lib/router.ts";
import { GlassButton } from "../ui/GlassButton.tsx";
import {
  IconBell,
  IconChevronLeft,
  IconEllipsis,
  IconEyeOff,
  IconLink,
  IconLinkOff,
  IconPencil,
  IconShare,
  IconTrash2,
} from "../ui/icons.tsx";
import { Menu, type MenuItem } from "../ui/Menu.tsx";
import { FollowButton } from "./FollowButton.tsx";
import { AirportDetailButton } from "./MapButtons.tsx";
import "./MapButtons.css";

export interface DetailNavProps {
  flight: FlightView | null;
  online: boolean;
  /** Wide layout: a bar inside the panel instead of glass buttons over the map. */
  inPanel: boolean;
  /** The Follow button shows: the plane has a fix at most ten minutes old. */
  canFollow?: boolean;
}

/**
 * The More menu's items: the share-link items (traveller only), then
 * edit, role, remove. Every action the old page had.
 */
function moreItems(
  f: FlightView,
  online: boolean,
  hasLink: boolean,
  hide: { show: boolean; hidden: boolean },
): MenuItem[] {
  if (isFriendView(f)) return friendItems(f, online);
  const items: MenuItem[] = [];
  if (hasLink) {
    items.push(
      {
        label: "Copy share link",
        icon: <IconLink />,
        onSelect: () => void copyShareLink(f),
      },
      {
        label: "Turn off share link",
        icon: <IconLinkOff />,
        note: online ? undefined : "Needs a connection",
        disabled: !online,
        onSelect: () => void turnOffFlightLink(f, online),
      },
    );
  }
  if (hide.show) {
    items.push({
      label: "Hide from friends",
      icon: <IconEyeOff />,
      checked: hide.hidden,
      ...(hasLink ? { separatorBefore: true } : {}),
      note: online ? undefined : "Needs a connection",
      disabled: !online,
      onSelect: () => void setHiddenFromFriends(f, !hide.hidden, online),
    });
  }
  items.push({
    label: f.role === "follower" ? "Edit your notes" : "Edit booking details",
    icon: <IconPencil />,
    ...(hasLink || hide.show ? { separatorBefore: true } : {}),
    onSelect: () => openEditBooking(f.id),
  });
  if (!f.manual) {
    const toTraveller = f.role === "follower";
    items.push({
      label: toTraveller ? "I'm on this flight" : "I'm only following it",
      note: online ? undefined : "Needs a connection",
      disabled: !online,
      onSelect: () => void setFlightRole(f, toTraveller ? "traveller" : "follower", online),
    });
  }
  items.push({
    label: "Remove flight",
    icon: <IconTrash2 />,
    destructive: true,
    onSelect: () => askRemove(f.id),
  });
  return items;
}

/** A friend's flight: its alert level, and following it. Nothing of yours to edit. */
function friendItems(f: FriendView, online: boolean): MenuItem[] {
  const { friend } = f;
  return [
    {
      label: "Alerts for this flight",
      note: levelValue(friend.myLevel, friend.defaultLevel, friend.name),
      chevron: true,
      onSelect: () =>
        openFriendAlerts({
          friendId: friend.id,
          flightId: f.id,
          name: friend.name,
          level: friend.myLevel,
          defaultLevel: friend.defaultLevel,
        }),
    },
    {
      label: "Follow this flight",
      note: online ? "Use your own alert switches" : "Needs a connection",
      icon: <IconBell />,
      separatorBefore: true,
      disabled: !online,
      onSelect: () => void followFriendFlight(f, online),
    },
  ];
}

/**
 * Back and More on the flight page: glass circles over the map on phones,
 * top left and top right; in the wide layout a bar at the top of the left panel.
 */
export function DetailNav({ flight, online, inPanel, canFollow = false }: DetailNavProps) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const open = anchor != null;
  const toggle = (e: { currentTarget: HTMLElement }) => {
    const el = e.currentTarget;
    setAnchor((cur) => (cur ? null : el));
  };
  const now = Math.floor(Date.now() / 1000);
  const shareable = flight != null && canShare(flight, now);
  const link = useFlightShareLink(flight?.id ?? "", shareable && online);
  const showHide = flight != null && visibleToFriends(flight, now);
  const hidden = useFlightHidden(flight?.id ?? "", showHide && online) ?? false;
  const items = flight
    ? moreItems(flight, online, shareable && link != null, { show: showHide, hidden })
    : [];
  const share = flight && shareable ? () => void shareFlight(flight, online) : null;
  const menu = (
    <Menu
      open={open && flight != null}
      anchor={anchor}
      label={flight ? `${flight.label} actions` : "Flight actions"}
      items={items}
      onClose={() => setAnchor(null)}
    />
  );

  if (inPanel) {
    return (
      <div class="sh-detailbar">
        <button type="button" class="sh-detailbar__back" onClick={() => navigate("/")}>
          <IconChevronLeft size={22} stroke={2.2} />
          Flights
        </button>
        {flight ? (
          <span class="sh-detailbar__end">
            {share ? (
              <button
                type="button"
                class="sh-detailbar__more"
                aria-label="Share flight"
                onClick={share}
              >
                <span class="ui-disc sh-detailbar__disc">
                  <IconShare size={20} stroke={2} />
                </span>
              </button>
            ) : null}
            <button
              type="button"
              class="sh-detailbar__more"
              aria-label="More"
              aria-haspopup="menu"
              aria-expanded={open}
              onClick={toggle}
            >
              <span class="ui-disc sh-detailbar__disc">
                <IconEllipsis size={20} stroke={2} />
              </span>
            </button>
          </span>
        ) : null}
        {menu}
      </div>
    );
  }

  return (
    <>
      <div class="sh-mapbtns sh-mapbtns--left">
        <GlassButton
          label="Back to flights"
          overMap
          icon={<IconChevronLeft size={20} stroke={2} />}
          onClick={() => navigate("/")}
        />
      </div>
      <div class="sh-mapbtns sh-mapbtns--right">
        {flight ? (
          <div class="sh-mapbtns__row">
            {share ? (
              <GlassButton
                label="Share flight"
                overMap
                icon={<IconShare size={20} stroke={2} />}
                onClick={share}
              />
            ) : null}
            <GlassButton
              label="More"
              overMap
              aria-haspopup="menu"
              aria-expanded={open}
              icon={<IconEllipsis size={20} stroke={2} />}
              onClick={toggle}
            />
          </div>
        ) : null}
        <FollowButton available={canFollow} />
        <AirportDetailButton />
      </div>
      {menu}
    </>
  );
}
