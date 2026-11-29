import { ALERT_LEVELS, alertLevelSub, alertLevelWord, type FriendAlertLevel } from "@jetward/core";
import { useEffect, useState } from "preact/hooks";
import { ApiError } from "../data/api.ts";
import { setFriendFlightLevel, useFriendFlights } from "../data/friend-flights.ts";
import { selectOnline, useStore } from "../data/store.ts";
import { showToast } from "../lib/toast.ts";
import { Banner } from "../ui/Banner.tsx";
import { Group } from "../ui/Field.tsx";
import { IconCheck, IconCloudOff } from "../ui/icons.tsx";
import { ModalSheet } from "../ui/ModalSheet.tsx";
import "./FriendAlertSheet.css";

/*
 * "Alerts for this flight": the receiver's level for one friend's flight, with
 * the same four rows as Settings › Friends › one friend, plus "Use Ada's default". Which flight is
 * open lives here at module level (the More menu opens it, FlightsScreen renders it).
 */

interface Target {
  friendId: string;
  flightId: string;
  name: string;
  /** The level the sheet starts from (the overridden level, or null for the default). */
  level: FriendAlertLevel | null;
  /** The friend's default level (what "Use Ada's default" means). */
  defaultLevel: FriendAlertLevel;
}

let target: Target | null = null;
const subs = new Set<() => void>();
const set = (next: Target | null) => {
  target = next;
  for (const s of subs) s();
};

export const openFriendAlerts = (t: Target) => set(t);
const close = () => set(null);

function useTarget(): Target | null {
  const [v, setV] = useState(target);
  useEffect(() => {
    const fn = () => setV(target);
    subs.add(fn);
    fn();
    return () => void subs.delete(fn);
  }, []);
  return v;
}

const NEEDS_CONNECTION = "Changing alerts needs a connection";

const labelOf = (l: FriendAlertLevel) => ALERT_LEVELS.find((x) => x.value === l)?.label ?? l;

/** The value shown on the menu row: "Landed (Ada's default)" or just "Everything". */
export function levelValue(
  level: FriendAlertLevel | null,
  defaultLevel: FriendAlertLevel,
  name: string,
): string {
  return level == null ? `${labelOf(defaultLevel)} (${name}'s default)` : labelOf(level);
}

export function FriendAlertSheet() {
  const t = useTarget();
  const online = useStore(selectOnline);
  const items = useFriendFlights();
  const [busy, setBusy] = useState(false);
  // Keep the last target while the sheet slides away.
  const [last, setLast] = useState<Target | null>(null);
  useEffect(() => {
    if (t) setLast(t);
  }, [t]);
  const shown = t ?? last;
  if (!shown) return null;
  // The list is the live copy of the level (it changes when you pick one).
  const live = items.find((i) => i.friendId === shown.friendId && i.flightId === shown.flightId);
  const level = live ? live.myLevel : shown.level;
  const defaultLevel = live ? live.friendDefaultLevel : shown.defaultLevel;
  const { name } = shown;

  async function choose(next: FriendAlertLevel | null) {
    if (!online) return showToast(NEEDS_CONNECTION);
    if (next === level || busy) return;
    setBusy(true);
    try {
      await setFriendFlightLevel(shown as Target, next);
      showToast(
        next == null
          ? `Alerts for this flight follow ${name}'s default.`
          : `Alerts for this flight: ${alertLevelWord(next)}.`,
      );
      close();
    } catch (err) {
      showToast(
        err instanceof ApiError && err.offline
          ? NEEDS_CONNECTION
          : "Couldn't save that. Try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  const row = (
    key: string,
    on: boolean,
    label: string,
    sub: string,
    next: FriendAlertLevel | null,
  ) => (
    // biome-ignore lint/a11y/useSemanticElements: a sheet row with a label and a sub line: radiogroup of radio buttons, as in Settings › Friends
    <button
      key={key}
      type="button"
      role="radio"
      aria-checked={on}
      aria-disabled={online ? undefined : "true"}
      class="ui-row fa-radio"
      onClick={() => void choose(next)}
    >
      <span class="fa-radio__text">
        <span class="t-body">{label}</span>
        <span class="t-foot t-ink2">{sub}</span>
      </span>
      {on ? <IconCheck size={20} stroke={2.4} class="fa-radio__check" /> : null}
    </button>
  );

  return (
    <ModalSheet open={t != null} title="Alerts for this flight" size="fit" onClose={close}>
      <div class="fa-sheet">
        {online ? null : (
          <Banner
            tone="neutral"
            icon={<IconCloudOff />}
            title={NEEDS_CONNECTION}
            class="fa-banner"
            role="status"
          />
        )}
        <Group>
          <div role="radiogroup" aria-label={`Alerts for ${name}'s flight`} class="fa-radios">
            {ALERT_LEVELS.map((l) =>
              row(l.value, level === l.value, l.label, alertLevelSub(l, name), l.value),
            )}
            {row(
              "default",
              level == null,
              `Use ${name}'s default`,
              `Now ${labelOf(defaultLevel)}.`,
              null,
            )}
          </div>
        </Group>
      </div>
    </ModalSheet>
  );
}
