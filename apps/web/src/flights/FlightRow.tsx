import type { FlightView } from "@jetward/core";
import type { TimeCtx } from "../lib/format.ts";
import { IconArriveDisc, IconCheck, IconDepartDisc, IconPlane } from "../ui/icons.tsx";
import { Pill } from "../ui/Pill.tsx";
import { NameChip } from "./NameChip.tsx";
import { type Rail, type RowModel, rowModel, type TimeCell } from "./row-model.ts";
import "./FlightRow.css";

export interface FlightRowProps {
  flight: FlightView;
  now: number;
  ctx: TimeCtx;
  /** "leaves in 9 hours" when this is the user's next flight (shown in the meta line). */
  leavesIn?: string | null;
}

/**
 * One flight on the home sheet: a flat link with the countdown rail on the left.
 * The link carries the whole sentence as its name; the parts inside are hidden from VoiceOver.
 */
export function FlightRow({ flight, now, ctx, leavesIn }: FlightRowProps) {
  return <FlightRowView model={rowModel(flight, now, ctx, leavesIn)} />;
}

function FlightRowView({ model: m }: { model: RowModel }) {
  return (
    <a href={m.href} class="fl-row" aria-label={m.ariaLabel} data-flight={m.id}>
      <RailView rail={m.rail} />
      <div class="fl-row__body" aria-hidden="true">
        <div class="fl-row__meta t-foot">
          <span class="fl-row__num">
            {m.friend ? <NameChip name={m.friend.name} initial={m.friend.initial} /> : null}
            {m.label}
            {m.tag ? ` · ${m.tag}` : null}
          </span>
          {m.meta.kind === "date" ? (
            <span class="fl-row__date">{m.meta.text}</span>
          ) : (
            <Pill tone={m.meta.tone} row>
              {m.meta.text}
            </Pill>
          )}
        </div>
        <p class="fl-row__title t-title3">
          {m.from} <span class="fl-row__to">to</span> {m.to}
        </p>
        <div class="fl-row__times">
          <TimeGroup cell={m.dep} icon={<IconDepartDisc size={16} />} />
          <TimeGroup cell={m.arr} icon={<IconArriveDisc size={16} />} />
          {m.duration ? <span class="fl-row__dur tnum">{m.duration}</span> : null}
        </div>
        {m.progress != null ? <Progress share={m.progress} /> : null}
        {m.checked ? <p class="fl-row__checked t-foot">{m.checked}</p> : null}
      </div>
    </a>
  );
}

function RailView({ rail }: { rail: Rail }) {
  switch (rail.kind) {
    case "count":
    case "date":
      return (
        <div
          class={rail.kind === "count" && rail.muted ? "fl-rail fl-rail--muted" : "fl-rail"}
          aria-hidden="true"
        >
          <b class="fl-rail__num">{rail.value}</b>
          {rail.unit ? <small class="fl-rail__unit t-caps">{rail.unit}</small> : null}
          {rail.kind === "date" && rail.year ? (
            <small class="fl-rail__year t-caps">{rail.year}</small>
          ) : null}
        </div>
      );
    case "dot":
      return (
        <div class={`fl-rail fl-rail--${rail.dot}`} aria-hidden="true">
          <span class="fl-rail__dot" />
          <small class="fl-rail__unit t-caps">{rail.unit}</small>
        </div>
      );
    case "landed":
      return (
        <div class="fl-rail fl-rail--landed" aria-hidden="true">
          <span class="fl-rail__check">
            <IconCheck size={14} stroke={3} />
          </span>
          <small class="fl-rail__unit t-caps">Landed</small>
        </div>
      );
    default:
      return (
        <div class="fl-rail fl-rail--muted" aria-hidden="true">
          <b class="fl-rail__num">–</b>
          <small class="fl-rail__unit t-caps">TBC</small>
        </div>
      );
  }
}

function TimeGroup({ cell, icon }: { cell: TimeCell; icon: preact.ComponentChildren }) {
  let timeCls = "fl-tg__time";
  if (cell.late) timeCls += " fl-tg__time--late";
  if (cell.muted || cell.time == null) timeCls += " fl-tg__time--muted";
  return (
    <span class="fl-tg">
      <span class="fl-tg__icon">{icon}</span>
      <span class="fl-tg__code">{cell.code}</span>
      {cell.was ? <s class="fl-tg__was">{cell.was}</s> : null}
      <span class={timeCls}>{cell.time ?? "--:--"}</span>
      {cell.plus > 0 ? <span class="t-plus1">+{cell.plus}</span> : null}
    </span>
  );
}

function Progress({ share }: { share: number }) {
  const pct = `${(Math.min(1, Math.max(0, share)) * 100).toFixed(1)}%`;
  return (
    <div class="fl-progress" style={{ "--p": pct }}>
      <span class="fl-progress__fill" />
      <span class="fl-progress__plane">
        <IconPlane size={16} />
      </span>
    </div>
  );
}

/** Loading placeholder: a rail block and three bars. */
export function FlightRowSkeleton() {
  return (
    <div class="fl-row fl-row--skeleton" aria-hidden="true">
      <div class="fl-rail">
        <span class="fl-skel fl-skel--rail" />
      </div>
      <div class="fl-row__body">
        <span class="fl-skel fl-skel--meta" />
        <span class="fl-skel fl-skel--title" />
        <span class="fl-skel fl-skel--times" />
      </div>
    </div>
  );
}
