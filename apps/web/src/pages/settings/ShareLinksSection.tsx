import { localDate } from "@jetward/core";
import { useState } from "preact/hooks";
import { type ShareLinkRow, useShareLinkList } from "../../data/share-links.ts";
import { selectOnline, useStore } from "../../data/store.ts";
import { turnOff } from "../../flights/share-flight.ts";
import { dateLabel, deviceTime } from "../../lib/format.ts";
import { Button } from "../../ui/Button.tsx";
import { Group } from "../../ui/Field.tsx";

/* ---- Share links ---- */

const FOOTER =
  "Anyone with a link sees the flight's status, times, gate and your first name, never your seat, notes or booking code. A link ends 24 h after landing.";

/** "Ends 14:41 tomorrow", or the 24 h rule while the flight is still to land. */
function endsLine(l: ShareLinkRow, now: number): string {
  if (l.endsAt == null) return "ends 24 h after landing";
  const day = (s: number) => {
    const d = new Date(s * 1000);
    return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000;
  };
  const diff = day(l.endsAt) - day(now);
  const d = new Date(l.endsAt * 1000);
  const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const when = diff <= 0 ? "today" : diff === 1 ? "tomorrow" : dateLabel(iso);
  return `ends ${deviceTime(l.endsAt)} ${when}`;
}

/** The sub line: the flight's date, then when the link ends. */
function subLine(l: ShareLinkRow, now: number): string {
  const ends = endsLine(l, now);
  if (l.endsAt != null) return ends.charAt(0).toUpperCase() + ends.slice(1);
  return `${l.dep != null ? dateLabel(localDate(l.dep, l.originTz)) : ""} · ${ends}`;
}

/**
 * One row per link you have on: the flight's name, when it ends, and a "Turn off" button with Undo.
 * Tapping the row opens the flight. Needs a connection (the links live on the server).
 */
export function ShareLinksSection() {
  const { links, failed } = useShareLinkList();
  const online = useStore(selectOnline);
  const [busy, setBusy] = useState<string | null>(null);
  const now = Math.floor(Date.now() / 1000);

  async function off(l: ShareLinkRow) {
    setBusy(l.linkId);
    await turnOff({ linkId: l.linkId, flightId: l.flightId });
    setBusy(null);
  }

  if (links === null) {
    return (
      <p class="t-subhead t-ink2 st-note" role="status">
        {failed || !online ? "Share links need a connection." : "Loading…"}
      </p>
    );
  }
  if (links.length === 0) {
    return (
      <>
        <p class="t-body t-ink2 st-note">No links are on. Share a flight from its page.</p>
        <p class="t-foot t-ink2 st-note">{FOOTER}</p>
      </>
    );
  }
  return (
    <Group level={2} footer={FOOTER}>
      {links.map((l) => (
        <div key={l.linkId} class="ui-row st-edit">
          <a href={`/f/${encodeURIComponent(l.flightId)}`} class="st-edit__text st-linkrow">
            <span class="t-body">
              {l.label} · {l.origin} to {l.dest}
            </span>
            <span class="t-foot t-ink2">{subLine(l, now)}</span>
          </a>
          <Button
            variant="destructive"
            small
            loading={busy === l.linkId ? "Turning off…" : false}
            disabled={online ? false : "focusable"}
            aria-label={`Turn off the link for ${l.label}, ${l.origin} to ${l.dest}`}
            onClick={() => void off(l)}
          >
            Turn off
          </Button>
        </div>
      ))}
    </Group>
  );
}
