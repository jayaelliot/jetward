import type { AlertEntry } from "@jetward/core";
import { useState } from "preact/hooks";
import { ApiError, api } from "../data/api.ts";
import { selectAlerts, selectFlights, selectOnline, useStore } from "../data/store.ts";
import { NameChip } from "../flights/NameChip.tsx";
import {
  type AlertIconKey,
  alertHref,
  alertIconKey,
  pushNotDelivered,
  quietNote,
} from "../lib/alert-log.ts";
import { dayHeading, deviceTime } from "../lib/format.ts";
import { initialOf } from "../lib/friends-model.ts";
import { useNow } from "../lib/hooks.ts";
import { Banner } from "../ui/Banner.tsx";
import { Button } from "../ui/Button.tsx";
import {
  IconBell,
  IconCircleX,
  IconCloudOff,
  IconInfo,
  IconLuggage,
  IconPlaneLanding,
  IconPlaneTakeoff,
  IconTriangleAlert,
} from "../ui/icons.tsx";
import "./Alerts.css";

/** Peek selector for the sheet's low detent: the first entry, or the empty state. */
export const ALERTS_PEEK = ".al-row, .al-empty";

const ICONS: Record<AlertIconKey, () => preact.JSX.Element> = {
  delay: () => <IconTriangleAlert size={16} />,
  cancelled: () => <IconCircleX size={16} />,
  takeoff: () => <IconPlaneTakeoff size={16} />,
  landing: () => <IconPlaneLanding size={16} />,
  belt: () => <IconLuggage size={16} />,
  info: () => <IconInfo size={16} />,
};

/**
 * Alert log: everything we told this user, newest first, as the sheet's
 * content under the "Alerts" title. The fallback for a missed push, so it also works offline from
 * what is stored on the device.
 */
export function Alerts() {
  const alerts = useStore(selectAlerts);
  const flights = useStore(selectFlights);
  const online = useStore(selectOnline);
  const now = useNow(60_000);
  const [older, setOlder] = useState<AlertEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const byId = new Map<number, AlertEntry>();
  for (const a of [...older, ...alerts]) byId.set(a.id, a);
  const all = [...byId.values()].sort((a, b) => b.id - a.id);
  const known = new Set(flights.map((f) => f.id));

  async function loadOlder() {
    const oldest = all[all.length - 1]?.id;
    if (!oldest) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ alerts: AlertEntry[] }>(`/api/alerts?before=${oldest}`);
      setOlder((cur) => [...cur, ...res.alerts]);
      if (res.alerts.length === 0) setDone(true);
    } catch (err) {
      setError(
        err instanceof ApiError && err.offline
          ? "Loading older alerts needs a connection."
          : "Couldn't load older alerts. Try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  const groups: Array<{ heading: string; items: AlertEntry[] }> = [];
  for (const a of all) {
    const heading = dayHeading(a.at, now);
    const last = groups[groups.length - 1];
    if (last && last.heading === heading) last.items.push(a);
    else groups.push({ heading, items: [a] });
  }

  if (all.length === 0) {
    return (
      <div class="al-empty">
        <span class="al-empty__disc" aria-hidden="true">
          <IconBell size={28} stroke={1.75} />
        </span>
        <h2 class="t-title2">No alerts yet</h2>
        <p class="al-empty__body t-subhead">
          Gate changes, delays, take-off and landing show up here, even when a push doesn't arrive.
        </p>
      </div>
    );
  }

  return (
    <div class="al">
      {!online ? (
        <p class="al-note t-foot">
          <IconCloudOff size={13} /> Offline · showing the alerts saved on this device
        </p>
      ) : null}
      {groups.map((g) => (
        <section key={g.heading} class="al-day">
          <h2 class="al-day__title t-title3">{g.heading}</h2>
          <ul class="al-list">
            {g.items.map((a) => {
              const failed = pushNotDelivered(a.pushStatus);
              const quiet = quietNote(a.pushStatus);
              const friend = a.friendId != null;
              const body = (
                <>
                  <span class="al-row__disc" aria-hidden="true">
                    {ICONS[alertIconKey(a.kind)]()}
                  </span>
                  <span class="al-row__text">
                    <span class="al-row__summary t-body">{a.summary}</span>
                    <span class="al-row__meta t-foot tnum">
                      {friend ? (
                        <NameChip
                          name={a.friendName ?? ""}
                          initial={initialOf(a.friendName ?? "")}
                        />
                      ) : null}
                      {friend ? " " : null}
                      {a.label} · {deviceTime(a.at)}
                      {failed ? <span class="al-row__warn"> · Push not delivered</span> : null}
                    </span>
                    {quiet ? <span class="al-row__quiet t-foot">{quiet}</span> : null}
                  </span>
                </>
              );
              const href = alertHref(a, known);
              return (
                <li key={a.id}>
                  {href ? (
                    <a class="al-row" href={href}>
                      {body}
                    </a>
                  ) : (
                    <div class="al-row al-row--static">{body}</div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      <div class="al-more">
        {error ? <Banner tone="bad" title={error} role="alert" class="al-more__err" /> : null}
        {done ? (
          <p class="t-subhead t-ink2">That's everything.</p>
        ) : (
          <Button
            variant="secondary"
            small
            disabled={!online ? "focusable" : false}
            loading={busy ? "Loading…" : false}
            onClick={() => void loadOlder()}
          >
            Load older alerts
          </Button>
        )}
        {!online && !done ? <p class="t-foot t-ink2">Needs a connection</p> : null}
      </div>
    </div>
  );
}
