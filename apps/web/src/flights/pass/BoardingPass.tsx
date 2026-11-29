import type { FlightView } from "@jetward/core";
import { useEffect, useRef, useState } from "preact/hooks";
import type { TimeCtx } from "../../lib/format.ts";
import { PassBack } from "./PassBack.tsx";
import { PassFront } from "./PassFront.tsx";
import { PassStub } from "./PassStub.tsx";
import type { PassPill } from "./pass-model.ts";
import "./BoardingPass.css";

export interface BoardingPassProps {
  f: FlightView;
  now: number;
  ctx: TimeCtx;
  pill: PassPill;
  gateWas: string | null;
  /** Booking edits waiting in the outbox. */
  pending: boolean;
  onEdit: () => void;
  /** Shared views never get the back of the pass. */
  shared?: boolean;
}

/**
 * The boarding pass: one object in two pieces on --card. The main piece flips
 * (front: the flight; back: your private booking) over 560 ms, a cross-fade under Reduce Motion;
 * the stub under the tear line holds the countdown, the phases and the landing stamp.
 */
export function BoardingPass({
  f,
  now,
  ctx,
  pill,
  gateWas,
  pending,
  onEdit,
  shared = false,
}: BoardingPassProps) {
  const [back, setBack] = useState(false);
  const flipped = useRef(false);
  const stageRef = useRef<HTMLDivElement>(null);

  // Focus follows the flip to the other face's button.
  useEffect(() => {
    if (!flipped.current) return;
    const sel = back ? '[data-flip="back"]' : '[data-flip="front"]';
    stageRef.current?.querySelector<HTMLElement>(sel)?.focus({ preventScroll: true });
  }, [back]);

  const flip = () => {
    flipped.current = true;
    setBack((b) => !b);
  };

  return (
    <div ref={stageRef} class="bp-stage">
      <div class="bp-3d">
        <div class={back ? "bp-flipper bp-flipper--back" : "bp-flipper"}>
          <PassFront
            f={f}
            now={now}
            ctx={ctx}
            gateWas={gateWas}
            hidden={back}
            {...(shared ? {} : { onFlip: flip })}
          />
          {shared ? null : (
            <PassBack f={f} pending={pending} hidden={!back} onFlip={flip} onEdit={onEdit} />
          )}
        </div>
      </div>
      <div class="bp-tear" aria-hidden="true" />
      <PassStub f={f} now={now} ctx={ctx} pill={pill} />
    </div>
  );
}
