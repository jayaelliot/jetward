import type { FlightView } from "@jetward/core";
import { useRef } from "preact/hooks";
import type { TimeCtx } from "../../lib/format.ts";
import { cityOf } from "../../ref/airports.ts";
import { IconRefreshCcw } from "../../ui/icons.tsx";
import {
  aircraftLine,
  arcProgress,
  type PassField,
  type PassTime,
  passFields,
  passHead,
  passLabel,
  passStep,
  passTimes,
} from "./pass-model.ts";
import { RouteArc } from "./RouteArc.tsx";
import { SecurityPattern } from "./SecurityPattern.tsx";

export interface PassFrontProps {
  f: FlightView;
  now: number;
  ctx: TimeCtx;
  /** The gate a change replaced, from the flight's updates. */
  gateWas: string | null;
  /** Hidden while the back shows (inert). */
  hidden: boolean;
  /** "Booking details" / "Your notes": turn the pass over. Absent for shared views. */
  onFlip?: () => void;
}

/** The front of the pass: head, route arc and codes, times, fields, aircraft. */
export function PassFront({ f, now, ctx, gateWas, hidden, onFlip }: PassFrontProps) {
  const codes = useRef<HTMLDivElement>(null);
  const head = passHead(f);
  const step = passStep(f, now);
  const { dep, arr } = passTimes(f, now, ctx);
  const fields = passFields(f, now, gateWas);
  const plane = aircraftLine(f);
  const diverted = f.state.status === "diverted";
  const toCode = diverted && f.divertedTo ? f.divertedTo : f.dest.iata;

  return (
    <article
      class="bp-face bp-face--front bp-main"
      aria-label={passLabel(f)}
      inert={hidden}
      aria-hidden={hidden ? "true" : undefined}
    >
      <header class="bp-head">
        <SecurityPattern />
        <div class="bp-head__lead">
          <h1 id="fd-title" class="bp-flight" tabIndex={-1}>
            {head.flight}
          </h1>
          {head.sub ? <p class="bp-sub">{head.sub}</p> : null}
        </div>
        <div class="bp-head__date">
          <p class="bp-date">{head.date}</p>
          {head.caption ? <p class="bp-sub">{head.caption}</p> : null}
        </div>
      </header>

      <div class="bp-route">
        <RouteArc codes={codes} progress={arcProgress(f, now)} plane={step === 2} />
        <div class="bp-codes" ref={codes}>
          <div data-end="from">
            <p class="bp-iata">{f.origin.iata}</p>
            <p class="bp-city">{cityOf(f.origin.iata)}</p>
          </div>
          <div class="bp-codes__end" data-end="to">
            <p class="bp-iata">{toCode}</p>
            {diverted ? (
              <p class="bp-city bp-city--bad">Diverted · planned {cityOf(f.dest.iata)}</p>
            ) : (
              <p class="bp-city">{cityOf(toCode)}</p>
            )}
          </div>
        </div>
      </div>

      <div class="bp-times">
        <TimeBlock t={dep} />
        <TimeBlock t={arr} end />
      </div>

      {fields.none ? (
        <p class="bp-fields bp-fields--none">{fields.none}</p>
      ) : fields.fields.length > 0 ? (
        <dl class="bp-fields">
          {fields.fields.map((x) => (
            <Field key={x.key} x={x} />
          ))}
        </dl>
      ) : null}

      <p class="bp-aircraft">
        <span>
          {plane.type ? (
            <>
              <b>{plane.type}</b>
              {plane.tail ? ` · ${plane.tail}` : ""}
            </>
          ) : (
            "Aircraft not announced yet"
          )}
        </span>
        {plane.trip ? <span class="tnum">{plane.trip}</span> : null}
      </p>

      {onFlip ? (
        <button type="button" class="bp-flipbtn" onClick={onFlip} data-flip="front">
          <IconRefreshCcw size={16} />
          {f.role === "follower" ? "Your notes" : "Booking details"}
        </button>
      ) : (
        <div class="bp-endpad" />
      )}
    </article>
  );
}

function TimeBlock({ t, end = false }: { t: PassTime; end?: boolean }) {
  const cls = ["bp-t__val"];
  if (t.late) cls.push("bp-t__val--late");
  if (t.muted) cls.push("bp-t__val--muted");
  return (
    <div class={end ? "bp-t bp-t--end" : "bp-t"}>
      <p class={cls.join(" ")}>
        {t.was ? (
          <>
            <span class="vh">Was </span>
            <s class="bp-t__was">{t.was}</s>
            <span class="vh">, now </span>
          </>
        ) : null}
        <span>{t.time ?? "--:--"}</span>
        {t.plus > 0 ? (
          <sup class="t-plus1">
            <span class="vh">, the next day</span>
            <span aria-hidden="true">+{t.plus}</span>
          </sup>
        ) : null}
      </p>
      <p class="bp-t__label">{t.label}</p>
    </div>
  );
}

function Field({ x }: { x: PassField }) {
  return (
    <div class="bp-field">
      <dt class="t-caps">{x.label}</dt>
      {x.value ? (
        <dd class={x.was ? "bp-v bp-v--changed" : x.key === "gate" ? "bp-v bp-v--gate" : "bp-v"}>
          {x.was ? (
            <>
              <span class="vh">
                {x.value}, changed from {x.was}
              </span>
              <span aria-hidden="true">
                {x.value}
                <span class="bp-new">New</span>
              </span>
            </>
          ) : (
            x.value
          )}
        </dd>
      ) : (
        <dd class="bp-v bp-v--missing">
          <span class="vh">{x.missing}</span>
          <span aria-hidden="true">–</span>
        </dd>
      )}
      {x.was ? (
        <dd class="bp-was" aria-hidden="true">
          Was {x.was}
        </dd>
      ) : null}
    </div>
  );
}
