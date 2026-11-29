import { bestTime, type FlightView } from "@jetward/core";
import { useEffect, useRef, useState } from "preact/hooks";
import { isPast } from "../lib/describe.ts";
import type { TimeCtx } from "../lib/format.ts";
import { Button } from "../ui/Button.tsx";
import { IconPlaneTakeoff } from "../ui/icons.tsx";
import { ConnectionStrip } from "./ConnectionStrip.tsx";
import { connectionsAfter } from "./connections.ts";
import { FlightRow, FlightRowSkeleton } from "./FlightRow.tsx";
import { type FriendView, friendKey, isFriendView } from "./friend-view.ts";
import { nextFlight } from "./next-flight.ts";
import "./FlightList.css";

export interface FlightListProps {
  flights: readonly FlightView[];
  /** Friends' flights: mixed in by departure time, never under "Past flights". */
  friendFlights?: readonly FriendView[];
  now: number;
  ctx: TimeCtx;
  /** First load: nothing cached yet and the first sync hasn't answered. */
  loading: boolean;
  onAddFlight: () => void;
}

/** Past flights shown before "Show all past flights". */
const PAST_SHOWN = 10;

const depOf = (f: FlightView) => bestTime(f.state.times.gateDep) ?? 0;

/** Upcoming rows with their connections, then past flights. */
export function FlightList({
  flights,
  friendFlights = [],
  now,
  ctx,
  loading,
  onAddFlight,
}: FlightListProps) {
  const [allPast, setAllPast] = useState(false);
  const isNew = useNewIds(flights);

  if (flights.length === 0 && friendFlights.length === 0) {
    if (loading) {
      return (
        <div class="fl-rows" aria-busy="true">
          <FlightRowSkeleton />
          <FlightRowSkeleton />
          <FlightRowSkeleton />
        </div>
      );
    }
    return <EmptyFlights onAddFlight={onAddFlight} />;
  }

  const upcoming: FlightView[] = [...flights.filter((f) => !isPast(f, now)), ...friendFlights].sort(
    (a, b) => depOf(a) - depOf(b),
  );
  const past = flights.filter((f) => isPast(f, now)).sort((a, b) => depOf(b) - depOf(a));
  const connections = connectionsAfter(upcoming);
  const next = nextFlight(upcoming, now);
  const shownPast = allPast ? past : past.slice(0, PAST_SHOWN);

  return (
    <div class="fl-rows">
      {upcoming.length > 0 ? (
        <ul class="fl-list" aria-label="Upcoming flights">
          {upcoming.map((f, i) => {
            // A connection joins two adjacent rows of the same person: yours, or one friend's.
            const connection = connections[i];
            return (
              <li
                key={isFriendView(f) ? friendKey(f) : f.id}
                class={!isFriendView(f) && isNew(f.id) ? "fl-item fl-item--new" : "fl-item"}
              >
                <div class="fl-item__inner">
                  <FlightRow
                    flight={f}
                    now={now}
                    ctx={ctx}
                    leavesIn={next?.id === f.id ? next.text : null}
                  />
                  {connection ? <ConnectionStrip connection={connection} /> : null}
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <p class="fl-none t-subhead">No upcoming flights.</p>
      )}

      {past.length > 0 ? (
        <section class="fl-past" aria-labelledby="fl-past-h">
          <h2 id="fl-past-h" class="fl-past__title t-title2">
            Past flights
          </h2>
          <ul class="fl-list">
            {shownPast.map((f) => (
              <li key={f.id} class="fl-item">
                <div class="fl-item__inner">
                  <FlightRow flight={f} now={now} ctx={ctx} />
                </div>
              </li>
            ))}
          </ul>
          {past.length > PAST_SHOWN ? (
            <button
              type="button"
              class="fl-more t-body"
              aria-expanded={allPast}
              onClick={() => setAllPast((v) => !v)}
            >
              {allPast ? "Show fewer past flights" : "Show all past flights"}
            </button>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}

/** Ids that arrived after the first render, so their rows can grow in. */
function useNewIds(flights: readonly FlightView[]): (id: string) => boolean {
  const seen = useRef<Set<string> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [fresh, setFresh] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    const ids = flights.map((f) => f.id);
    if (seen.current === null) {
      // Nothing is "new" on the first list we get (cache or first sync).
      if (ids.length > 0) seen.current = new Set(ids);
      return;
    }
    const known = seen.current;
    const added = ids.filter((id) => !known.has(id));
    for (const id of ids) known.add(id);
    if (added.length === 0) return;
    setFresh(new Set(added));
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      setFresh(new Set());
    }, 400);
  }, [flights]);
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );
  return (id) => fresh.has(id);
}

function EmptyFlights({ onAddFlight }: { onAddFlight: () => void }) {
  return (
    <div class="fl-empty">
      <span class="fl-empty__disc" aria-hidden="true">
        <IconPlaneTakeoff size={28} stroke={1.75} />
      </span>
      <h2 class="t-title2">No flights yet</h2>
      <p class="fl-empty__body t-subhead">
        Add a flight by its number and date. It appears here with live times.
      </p>
      <Button variant="primary" onClick={onAddFlight}>
        Add a flight
      </Button>
    </div>
  );
}
