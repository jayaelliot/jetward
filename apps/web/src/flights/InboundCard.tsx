import type { FlightView } from "@jetward/core";
import type { LiveEntry } from "../data/live.ts";
import { clockText, type TimeCtx } from "../lib/format.ts";
import { useNow } from "../lib/hooks.ts";
import { setInboundFocus, useInboundFocus } from "../map/stage.ts";
import { IconChevronLeft, IconChevronRight } from "../ui/icons.tsx";
import { Pill } from "../ui/Pill.tsx";
import { knockOn } from "./knock-on.ts";
import { LiveCard } from "./LiveCard.tsx";
import { inboundTitle } from "./live-model.ts";
import "./DetailCards.css";
import "./LiveCard.css";

const minutes = (s: number) => Math.round(s / 60);

/**
 * The inbound view: before take-off, while the aircraft that will fly us is in
 * the air, the Live card shows its readouts, with the knock-on line (will it be here in time?) and
 * a title that is also the button for the map focus.
 */
export function InboundCard({ f, live, ctx }: { f: FlightView; live: LiveEntry; ctx: TimeCtx }) {
  const now = useNow(5_000);
  const focus = useInboundFocus();
  const k = knockOn(f, f.adsb?.lastFix, now);
  const clock = (at: number) => clockText(at, f.origin.tz, ctx);
  return (
    <LiveCard f={f} live={live} title={<InboundTitle text={inboundTitle(f)} focus={focus} />}>
      {k ? (
        k.late ? (
          <div class="lv-knock">
            <Pill tone="warn" mark="alert">
              Likely leaves ~{clock(k.leaves)} (+{minutes(k.lateBy)} min)
            </Pill>
            <p class="t-foot">
              Our estimate: lands {clock(k.lands)}, plus {minutes(k.turnaround)} min to turn round.
            </p>
          </div>
        ) : (
          <p class="lv-knock t-foot">Lands ~{clock(k.lands)}, in time for your departure.</p>
        )
      ) : null}
    </LiveCard>
  );
}

/** The title as a button that frames the aircraft on the map, and back. */
function InboundTitle({ text, focus }: { text: string; focus: boolean }) {
  return (
    <button type="button" class="lv-titlebtn" onClick={() => setInboundFocus(!focus)}>
      <span>{text}</span>
      <span class="vh">. {focus ? "Show my flight" : "Show your plane on the map"}</span>
      <span class="lv-titlebtn__go t-foot" aria-hidden="true">
        {focus ? (
          <>
            <IconChevronLeft size={16} stroke={2.2} />
            Show my flight
          </>
        ) : (
          <>
            Show on map
            <IconChevronRight size={16} stroke={2.2} />
          </>
        )}
      </span>
    </button>
  );
}
