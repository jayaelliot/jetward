import { bestTime, type FlightView } from "@jetward/core";
import { clockText, type TimeCtx } from "../lib/format.ts";
import { Group } from "../ui/Field.tsx";
import { IconChevronRight } from "../ui/icons.tsx";
import { Pill } from "../ui/Pill.tsx";
import {
  connectionPill,
  connectionSpoken,
  connectionSub,
  type PreviousLeg,
} from "./connections.ts";
import { friendHref, isFriendView } from "./friend-view.ts";
import "./ConnectionStrip.css";

/**
 * "Connection from MU 736" on the second leg's detail, above Times: the first leg's
 * flight number, the time on the ground and when it lands, the same word as the strip, and a
 * chevron to the first leg. Yours opens `/f/<id>`, a friend's their detail route.
 */
export function ConnectionRow({
  prev,
  ctx,
}: {
  prev: PreviousLeg;
  /** The viewer's time preferences (24 h or 12 h, local or home zone). */
  ctx: TimeCtx;
}) {
  const { first, connection } = prev;
  const arr = bestTime(first.state.times.gateArr) ?? bestTime(first.state.times.rwyArr);
  const landsAt = arr != null ? clockText(arr, first.dest.tz, ctx) : null;
  const pill = connectionPill(connection);
  const href = hrefOf(first);
  const sub = connectionSub(connection, landsAt);
  return (
    <Group class="fd-conn">
      <a
        class="ui-row fd-conn__row"
        href={href}
        aria-label={`Connection from ${first.label}. ${connectionSpoken(connection)}${landsAt ? ` Lands ${landsAt}.` : ""}`}
      >
        <span class="ui-row__label" aria-hidden="true">
          <span class="fd-conn__title">Connection from {first.label}</span>
          <span class="fd-conn__sub t-subhead">{sub}</span>
        </span>
        {pill ? (
          <span class="fd-conn__pill" aria-hidden="true">
            <Pill tone={pill.tone} row>
              {pill.text}
            </Pill>
          </span>
        ) : null}
        <IconChevronRight size={14} stroke={2.4} class="ui-row__chev" />
      </a>
    </Group>
  );
}

const hrefOf = (f: FlightView) =>
  isFriendView(f) ? friendHref(f.id, f.friend.id) : `/f/${encodeURIComponent(f.id)}`;
