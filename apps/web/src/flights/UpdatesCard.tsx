import type { AlertEntry } from "@jetward/core";
import type { ComponentChildren } from "preact";
import { dayHeading, deviceTime } from "../lib/format.ts";
import {
  IconCircleX,
  IconClock,
  IconInfo,
  IconLuggage,
  IconPlaneLanding,
  IconPlaneTakeoff,
  IconTriangleAlert,
} from "../ui/icons.tsx";
import "./DetailCards.css";

const KIND_ICON: Record<string, () => ComponentChildren> = {
  delay: () => <IconClock />,
  earlier: () => <IconClock />,
  inbound_late: () => <IconClock />,
  cancelled: () => <IconCircleX />,
  diverted: () => <IconTriangleAlert />,
  took_off: () => <IconPlaneTakeoff />,
  landed: () => <IconPlaneLanding />,
  before_arrival: () => <IconPlaneLanding />,
  belt: () => <IconLuggage />,
};

const BAD = new Set(["cancelled", "diverted"]);

export interface UpdatesCardProps {
  /** Newest first; null while the first load runs. */
  entries: readonly AlertEntry[] | null;
  /** The list may be partial: offline, or the history call failed. */
  partial: boolean;
  now: number;
}

/**
 * Updates: what changed on this flight, newest first, each with a
 * kind icon, the summary and when. Offline it shows what this device has, and says so.
 */
export function UpdatesCard({ entries, partial, now }: UpdatesCardProps) {
  return (
    <section class="fd-section" aria-labelledby="fd-updates-h">
      <h2 id="fd-updates-h" class="fd-section__title t-title2">
        Updates
      </h2>
      <div class="fd-card">
        {entries == null ? (
          <p class="fd-empty t-subhead">Loading updates…</p>
        ) : entries.length === 0 ? (
          <p class="fd-empty t-subhead">
            {partial
              ? "Needs a connection to load the updates."
              : "No updates yet. Changes to this flight appear here."}
          </p>
        ) : (
          <ul class="fd-updates">
            {entries.map((e) => (
              <li key={e.id} class="fd-update">
                <span
                  class={
                    BAD.has(e.kind) ? "fd-update__icon fd-update__icon--bad" : "fd-update__icon"
                  }
                  aria-hidden="true"
                >
                  {(KIND_ICON[e.kind] ?? (() => <IconInfo />))()}
                </span>
                <span class="fd-update__text t-body">{summaryText(e)}</span>
                <span class="fd-update__time t-foot tnum">
                  {dayHeading(e.at, now)}, {deviceTime(e.at)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
      {partial && entries && entries.length > 0 ? (
        <p class="fd-note t-foot">Needs a connection to load older updates.</p>
      ) : null}
    </section>
  );
}

/** Drop the "KL 897: " prefix the alert summaries carry; the page already names the flight. */
export function summaryText(e: Pick<AlertEntry, "summary" | "label">): string {
  const s = e.summary.trim();
  const prefix = `${e.label}: `;
  const text = s.startsWith(prefix) ? s.slice(prefix.length) : s;
  return text.charAt(0).toUpperCase() + text.slice(1);
}
