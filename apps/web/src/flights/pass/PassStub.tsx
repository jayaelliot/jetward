import type { FlightView } from "@jetward/core";
import type { TimeCtx } from "../../lib/format.ts";
import { Pill } from "../../ui/Pill.tsx";
import { type CountValue, type PassPill, passStep, phaseTrack, stubCount } from "./pass-model.ts";

export interface PassStubProps {
  f: FlightView;
  now: number;
  ctx: TimeCtx;
  pill: PassPill;
}

const UNIT_WORDS: Record<string, string> = {
  d: "days",
  h: "hours",
  m: "minutes",
  "m ago": "minutes ago",
  "h ago": "hours ago",
};

function spoken(v: CountValue): string {
  if (v.kind !== "parts") return v.text === "–" ? "not known" : v.text;
  return v.parts.map((p) => `${p.n} ${UNIT_WORDS[p.u] ?? p.u}`).join(" ");
}

/**
 * The stub under the tear line: the countdown with the status pill, the five
 * phases, and the landing stamp row. The countdown has no live region; FlightDetail
 * announces only status, gate and delay changes.
 */
export function PassStub({ f, now, ctx, pill }: PassStubProps) {
  const count = stubCount(f, now, ctx);
  const step = passStep(f, now);
  const cancelled = f.state.status === "cancelled";
  // Cancelled and diverted say it in the countdown itself; a pill would only repeat it.
  const quiet = cancelled || f.state.status === "diverted";

  return (
    <div class="bp-stub">
      <div class="bp-stub__in">
        <div class="bp-count">
          <div class="bp-count__main">
            {count.lead ? <p class="bp-count__lead">{count.lead}</p> : null}
            <p class={`bp-count__big bp-count__big--${count.tone}`}>
              <span class="vh">{spoken(count.value)}</span>
              <span aria-hidden="true">
                {count.value.kind === "parts"
                  ? count.value.parts.map((p, i) => (
                      <span key={p.u} class="bp-count__part">
                        {i > 0 ? " " : null}
                        {p.n}
                        <small>{p.u}</small>
                      </span>
                    ))
                  : count.value.text}
              </span>
            </p>
          </div>
          {quiet ? null : (
            <Pill tone={pill.tone} live={pill.live}>
              {pill.text}
            </Pill>
          )}
        </div>

        {step == null ? null : <Phases step={step} />}
      </div>
    </div>
  );
}

function Phases({ step }: { step: number }) {
  const track = phaseTrack(step);
  return (
    <ol class="bp-phases" style={{ "--fill": `${track.fill}%` }} aria-label="Flight progress">
      {track.steps.map((s, i) => {
        const cls = ["bp-ph", `bp-ph--${s.state}`];
        if (i === track.current) cls.push("bp-ph--now");
        return (
          <li
            key={s.label}
            class={cls.join(" ")}
            aria-current={i === track.current ? "step" : undefined}
          >
            <i aria-hidden="true" />
            <span>{s.label}</span>
          </li>
        );
      })}
    </ol>
  );
}
