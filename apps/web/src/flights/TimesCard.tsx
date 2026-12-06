import {
  bestTime,
  CONFIG,
  type FlightView,
  localDate,
  scheduledTime,
  type TimeTriple,
} from "@jetward/core";
import { clock, type TimeCtx } from "../lib/format.ts";
import { useNow } from "../lib/hooks.ts";
import { setInboundFocus, useInboundFocus } from "../map/stage.ts";
import { IconChevronLeft, IconChevronRight } from "../ui/icons.tsx";
import { Pill } from "../ui/Pill.tsx";
import { inboundInAir, inboundPlane } from "./inbound-plane.ts";
import { blockTime, expectedBlockSeconds, formatBlock } from "./pass/pass-model.ts";
import "./DetailCards.css";

const LATE_S = CONFIG.alerts.timeChange;

export interface TimeRow {
  key: string;
  label: string;
  sched: string | null;
  latest: string | null;
  /** "ok" on time, "warn" 5 min or more late, null when there is nothing to judge. */
  tone: "ok" | "warn" | null;
  /** "Actual" once the moment has happened; the last row adds the belt. */
  caption: string | null;
  schedPlus: number;
  latestPlus: number;
}

/** Days after the flight's departure date ("+1"), at the event's own airport. */
function plusOf(f: FlightView, at: number | null, tz: string): number {
  if (at == null) return 0;
  const day = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 86_400_000;
  return Math.max(0, Math.round(day(localDate(at, tz)) - day(f.depDate)));
}

/** The four moments with their timetable and latest times. Pure. */
export function timeRows(f: FlightView, ctx: TimeCtx): TimeRow[] {
  const t = f.state.times;
  const rows: [string, string, TimeTriple, string][] = [
    ["gateDep", "Gate departure", t.gateDep, f.origin.tz],
    ["rwyDep", "Take-off", t.rwyDep, f.origin.tz],
    ["rwyArr", "Landing", t.rwyArr, f.dest.tz],
    ["gateArr", "Gate arrival", t.gateArr, f.dest.tz],
  ];
  const cancelled = f.state.status === "cancelled";
  return rows.map(([key, label, tr, tz]) => {
    const s = scheduledTime(tr);
    const b = cancelled ? null : bestTime(tr);
    const hasNews = !cancelled && (tr.estimated != null || tr.actual != null);
    const d = b != null && s != null ? b - s : null;
    const caption = [
      tr.actual != null && !cancelled
        ? key === "rwyArr" && f.landingEstimated
          ? "Estimated"
          : "Actual"
        : null,
      key === "gateArr" && f.state.arrBelt ? `Belt ${f.state.arrBelt}` : null,
    ]
      .filter(Boolean)
      .join(" · ");
    return {
      key,
      label,
      sched: s == null ? null : clock(s, tz, ctx).main,
      latest: hasNews && b != null ? clock(b, tz, ctx).main : null,
      tone: hasNews && d != null ? (d >= LATE_S ? "warn" : "ok") : null,
      caption: caption || null,
      schedPlus: plusOf(f, s, tz),
      latestPlus: hasNews ? plusOf(f, b, tz) : 0,
    };
  });
}

export interface FlightTimeRow {
  /** The timetable's gate-to-gate time ("10 h"), or null. */
  sched: string | null;
  /** The expected one from the latest gate times, only when it differs from the timetable's. */
  latest: string | null;
  /** "Actual" once the aircraft is at the gate. */
  caption: string | null;
}

/** The "Flight time" row under the four moments: timetable against what is expected now. Pure. */
export function flightTimeRow(f: FlightView): FlightTimeRow | null {
  const sched = blockTime(f);
  const sec = expectedBlockSeconds(f);
  const best = sec == null ? null : formatBlock(sec);
  if (sched == null && best == null) return null;
  const t = f.state.times;
  const hasNews =
    t.gateDep.estimated != null ||
    t.gateDep.actual != null ||
    t.gateArr.estimated != null ||
    t.gateArr.actual != null;
  const done = t.gateDep.actual != null && t.gateArr.actual != null;
  return {
    sched,
    latest: hasNews && best != null ? best : null,
    caption: done && best != null ? "Actual" : null,
  };
}

function Plus({ n }: { n: number }) {
  return n > 0 ? (
    <sup class="t-plus1">
      <span class="vh">, the next day</span>
      <span aria-hidden="true">+{n}</span>
    </sup>
  ) : null;
}

const INBOUND_LANDED = new Set(["landed", "arrived"]);

/**
 * Times: gate and runway times, timetable against latest, on a radius-16
 * card; then the inbound aircraft when we know it.
 */
export function TimesCard({ f, ctx }: { f: FlightView; ctx: TimeCtx }) {
  const rows = timeRows(f, ctx);
  const flightTime = flightTimeRow(f);
  const i = f.inbound;
  return (
    <section class="fd-section" aria-labelledby="fd-times-h">
      <h2 id="fd-times-h" class="fd-section__title t-title2">
        Times
      </h2>
      <div class="fd-card">
        <table class="fd-times">
          <thead>
            <tr>
              <th scope="col">
                <span class="vh">Moment</span>
              </th>
              <th scope="col" class="t-caps">
                Scheduled
              </th>
              <th scope="col" class="t-caps">
                Latest
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <th scope="row">{r.label}</th>
                <td class="tnum">
                  {r.sched ?? <span class="fd-dim">–</span>}
                  <Plus n={r.schedPlus} />
                </td>
                <td class="tnum">
                  {r.latest ? (
                    <span class={r.tone === "warn" ? "fd-warn" : r.tone === "ok" ? "fd-ok" : ""}>
                      {r.latest}
                      <Plus n={r.latestPlus} />
                    </span>
                  ) : (
                    <span class="fd-dim">–</span>
                  )}
                  {r.caption ? <span class="fd-times__cap">{r.caption}</span> : null}
                </td>
              </tr>
            ))}
            {flightTime ? (
              <tr key="flightTime">
                <th scope="row">Flight time</th>
                <td class="tnum">{flightTime.sched ?? <span class="fd-dim">–</span>}</td>
                <td class="tnum">
                  {flightTime.latest ?? <span class="fd-dim">–</span>}
                  {flightTime.caption ? (
                    <span class="fd-times__cap">{flightTime.caption}</span>
                  ) : null}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
        {i ? (
          <p class="fd-inbound">
            <span>
              Inbound <b>{i.flight}</b> from {i.origin}
            </span>
            {INBOUND_LANDED.has(i.status) ? (
              <Pill tone="ok">
                {i.arr != null ? `Landed ${clock(i.arr, f.origin.tz, ctx).main}` : "Landed"}
              </Pill>
            ) : i.status === "cancelled" ? (
              <Pill tone="bad">Cancelled</Pill>
            ) : i.arr != null ? (
              <Pill tone="neutral">Due {clock(i.arr, f.origin.tz, ctx).main}</Pill>
            ) : null}
          </p>
        ) : null}
        <YourPlane f={f} ctx={ctx} />
      </div>
    </section>
  );
}

/** Rounded for a line of prose: 40, 150, 1,200 km. */
const roughKm = (km: number) =>
  (km < 100
    ? Math.round(km / 10) * 10
    : km < 1000
      ? Math.round(km / 50) * 50
      : Math.round(km / 100) * 100
  ).toLocaleString("en-GB");

/**
 * Where is my plane: the aircraft that will fly this flight, from the server's
 * adsb.lol checks in the last 3 h before take-off. Shown under the inbound flight when we know it.
 */
function YourPlane({ f, ctx }: { f: FlightView; ctx: TimeCtx }) {
  const now = useNow(30_000);
  const focus = useInboundFocus();
  const p = inboundPlane(f, now);
  if (!p) return null;
  const name = p.tail ? (
    <>
      Your plane <b>{p.tail}</b>
    </>
  ) : (
    "Your plane"
  );
  const city = f.origin.iata;
  const body =
    p.kind === "parked" ? (
      <>
        <span>
          {name} is at {city}
        </span>
        <Pill tone="ok">On the ground</Pill>
      </>
    ) : p.kind === "inbound" ? (
      <>
        <span>
          {name} is {roughKm(p.km)} km out, on its way to {city}
        </span>
        {p.eta != null ? (
          <Pill tone="neutral">Lands {clock(p.eta, f.origin.tz, ctx).main}</Pill>
        ) : null}
      </>
    ) : (
      <span>
        {name} is {p.onGround ? "on the ground" : "in the air"} {roughKm(p.km)} km from {city}
      </span>
    );
  // In the air before our take-off: the row becomes the button for the map focus.
  if (!inboundInAir(f, now)) {
    return (
      <p class="fd-inbound" role="status">
        {body}
      </p>
    );
  }
  return (
    <button
      type="button"
      class="fd-inbound fd-inbound--btn"
      onClick={() => setInboundFocus(!focus)}
    >
      {body}
      <span class="vh">. {focus ? "Show my flight" : "Show your plane on the map"}</span>
      <span class="fd-inbound__go" aria-hidden="true">
        {focus ? (
          <IconChevronLeft size={16} stroke={2.2} />
        ) : (
          <IconChevronRight size={16} stroke={2.2} />
        )}
      </span>
    </button>
  );
}
