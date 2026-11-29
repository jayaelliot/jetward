import type { FlightView } from "@jetward/core";
import type { ComponentChildren } from "preact";
import { type LiveEntry, resumeLive } from "../data/live.ts";
import { useNow } from "../lib/hooks.ts";
import { useSettings } from "../lib/me.ts";
import { Button } from "../ui/Button.tsx";
import { IconTriangleAlert } from "../ui/icons.tsx";
import { liveCardModel } from "./live-model.ts";
import "./DetailCards.css";
import "./LiveCard.css";

export interface LiveCardProps {
  /** The flight with the live fixes merged in. */
  f: FlightView;
  live: LiveEntry;
  /** The section title; "Live" while airborne. The inbound variant passes its own. */
  title?: ComponentChildren;
  /** Id of the title, for `aria-labelledby`. Defaults to one per flight. */
  titleId?: string;
  /** Room for the inbound variant's knock-on line, between the readouts and the footer. */
  children?: ComponentChildren;
}

/**
 * The Live card: under the boarding pass while the plane is in the air. Four
 * readouts in the Settings units, an extras line, the emergency treatment, and a footer that says
 * how old the position is. The values are not live regions (they change every 15 s); only the
 * emergency line is an alert, once, when it first appears. All numbers come from live-model.ts.
 */
export function LiveCard({ f, live, title = "Live", titleId, children }: LiveCardProps) {
  const settings = useSettings();
  // Ticks every second so the footer's age runs on between the 15 s fixes.
  const now = useNow(1_000);
  const m = liveCardModel({ f, state: live.state, fixes: live.fixes, now }, settings);
  const id = titleId ?? `fd-live-h-${f.id}`;
  const bad = m.emergency != null;
  return (
    <section class="fd-section fd-live" aria-labelledby={id}>
      <h2 id={id} class={`fd-section__title t-title2${bad ? " fd-live__title--bad" : ""}`}>
        {title}
      </h2>
      <div class={`fd-card lv${bad ? " lv--bad" : ""}`}>
        {m.emergency ? (
          <p class="lv-alert" role="alert">
            <span class="lv-alert__icon" aria-hidden="true">
              <IconTriangleAlert />
            </span>
            <span>{m.emergency.text}</span>
          </p>
        ) : null}
        {m.tiles ? (
          <dl class={`lv-grid${m.dim ? " lv-grid--dim" : ""}`}>
            {m.tiles.map((t) => (
              <div key={t.key} class="lv-tile">
                <dt class="t-foot">{t.label}</dt>
                <dd class={`lv-value tnum${t.value == null ? " lv-value--none" : ""}`}>
                  {t.value ?? "—"}
                </dd>
              </div>
            ))}
          </dl>
        ) : (
          <p class="lv-empty t-subhead">{m.empty}</p>
        )}
        {m.extras ? <p class="lv-extras t-foot tnum">{m.extras}</p> : null}
        {children}
        {m.footer ? (
          <p class="lv-footer t-foot">
            <span>
              <span class="tnum">{m.footer.text}</span>
              {m.footer.source ? (
                <>
                  <span aria-hidden="true">{" · "}</span>
                  <a href="/data-sources" class="fd-credit__link">
                    adsb.lol
                  </a>
                </>
              ) : null}
            </span>
            {m.footer.resume ? (
              <Button variant="plain" small class="lv-resume" onClick={() => resumeLive(f.id)}>
                Resume
              </Button>
            ) : null}
          </p>
        ) : null}
      </div>
    </section>
  );
}
