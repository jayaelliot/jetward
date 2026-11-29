import type { BookingField, FlightView } from "@jetward/core";
import { dateLabel } from "../../lib/format.ts";
import { IconLock, IconPencil, IconRefreshCcw } from "../../ui/icons.tsx";
import { SecurityPattern } from "./SecurityPattern.tsx";

export interface PassBackProps {
  f: FlightView;
  /** Edits waiting in the outbox: the head says they're saved here only. */
  pending: boolean;
  hidden: boolean;
  onFlip: () => void;
  onEdit: () => void;
}

const LABELS: Partial<Record<BookingField, string>> = {
  pnr: "Booking ref",
  seat: "Seat",
  cabin: "Cabin",
  reason: "Trip",
};

/**
 * The back of the pass: your private booking. Built only from the
 * signed-in user's own link; shared views never render it. Followers keep only the trip reason
 * and notes, and the back is titled "Your notes".
 */
export function PassBack({ f, pending, hidden, onFlip, onEdit }: PassBackProps) {
  const follower = f.role === "follower";
  const keys: BookingField[] = follower ? ["reason"] : ["pnr", "seat", "cabin", "reason"];
  const notes = f.booking.notes?.trim();
  return (
    <article
      class="bp-face bp-face--back bp-main"
      aria-label={follower ? "Your notes" : "Your booking"}
      inert={hidden}
      aria-hidden={hidden ? "true" : undefined}
    >
      <header class="bp-head">
        <SecurityPattern />
        <div class="bp-head__lead">
          <h2 class="bp-flight">{follower ? "Your notes" : "Your booking"}</h2>
          <p class="bp-sub">
            {pending
              ? "Saved on this device · syncs later"
              : `${f.label} · ${dateLabel(f.depDate)}`}
          </p>
        </div>
      </header>
      {/* Balanced like the front: the fields sit centred in the space the front's route
          takes, and the lock line sits under a hairline where the front has its aircraft line. */}
      <div class="bp-back">
        <div class="bp-back__body">
          <dl class="bp-grid">
            {keys.map((k) => {
              const v = f.booking[k]?.trim();
              return (
                <div key={k}>
                  <dt class="t-caps">{LABELS[k]}</dt>
                  <dd class="bp-v">
                    {v ? (
                      v
                    ) : (
                      <button type="button" class="bp-add" onClick={onEdit}>
                        Add<span class="vh"> {LABELS[k]?.toLowerCase()}</span>
                      </button>
                    )}
                  </dd>
                </div>
              );
            })}
          </dl>
          {notes ? <p class="bp-notes t-subhead">{notes}</p> : null}
        </div>
        <p class="bp-lock">
          <IconLock size={16} />
          <span>Only you can see this side. Friends who follow this flight never do.</span>
        </p>
        <div class="bp-back__actions">
          <button type="button" class="bp-flipbtn bp-flipbtn--flush" onClick={onEdit}>
            <IconPencil size={16} />
            Edit
          </button>
          <button
            type="button"
            class="bp-flipbtn bp-flipbtn--flush"
            onClick={onFlip}
            data-flip="back"
          >
            <IconRefreshCcw size={16} />
            Back to the pass
          </button>
        </div>
      </div>
    </article>
  );
}
