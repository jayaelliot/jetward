import type { UserSettings } from "@jetward/core";
import { useEffect, useMemo, useState } from "preact/hooks";
import { ApiError } from "../../data/api.ts";
import {
  cancelFriendInvite,
  openFriendInvite,
  restoreFriendInvite,
  useFriends,
} from "../../data/friends.ts";
import { selectFlights, selectOnline, useStore } from "../../data/store.ts";
import {
  expiryDay,
  type Friend,
  type FriendInvite,
  friendSub,
  initialOf,
} from "../../lib/friends-model.ts";
import { useMe } from "../../lib/me.ts";
import { homeAirportOf, quietFooter, withQuiet } from "../../lib/quiet-hours.ts";
import { showToast } from "../../lib/toast.ts";
import { airport, useAirportsReady } from "../../ref/airports.ts";
import { Banner } from "../../ui/Banner.tsx";
import { Button } from "../../ui/Button.tsx";
import { Group, Row } from "../../ui/Field.tsx";
import { IconChevronRight, IconCloudOff, IconMoon, IconPlus, IconUsers } from "../../ui/icons.tsx";
import { ModalSheet } from "../../ui/ModalSheet.tsx";
import { Switch } from "../../ui/Segmented.tsx";
import "./Friends.css";

/* ---- Settings › Friends ---- */

const NEEDS_CONNECTION = "Changing friends needs a connection";

/** Settings › Friends: your friends, "Invite a friend", and the invites still open. */
export function FriendsSection({
  settings,
  change,
}: {
  settings: UserSettings;
  change: (patch: Partial<UserSettings>) => Promise<void>;
}) {
  const { friends, invites, failed } = useFriends();
  const online = useStore(selectOnline);
  const me = useMe();
  const [sheet, setSheet] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  async function cancel(inv: FriendInvite) {
    setBusy(inv.id);
    try {
      await cancelFriendInvite(inv);
    } catch {
      setBusy(null);
      showToast(online ? "Couldn't cancel the invite. Try again." : NEEDS_CONNECTION);
      return;
    }
    setBusy(null);
    showToast("Invite cancelled.", {
      label: "Undo",
      run: () => {
        restoreFriendInvite(inv).catch(() =>
          showToast("Couldn't bring the invite back. Make a new one."),
        );
      },
    });
  }

  if (friends === null) {
    return (
      <p class="t-subhead t-ink2 st-note" role="status">
        {failed || !online ? "Friends need a connection." : "Loading…"}
      </p>
    );
  }

  return (
    <>
      {online ? null : (
        <Banner
          tone="neutral"
          icon={<IconCloudOff />}
          title={NEEDS_CONNECTION}
          class="fr-banner"
          role="status"
        />
      )}
      {friends.length === 0 ? (
        <p class="t-subhead t-ink2 st-note">
          No friends yet. Invite someone who already uses Jetward.
        </p>
      ) : (
        <Group>
          {friends.map((f) => (
            <FriendRow key={f.id} friend={f} />
          ))}
        </Group>
      )}

      <Group
        footer={
          <>
            The link works once, for 7 days, for someone who already uses Jetward.{" "}
            {me?.role === "owner"
              ? "New people: Admin › Invites."
              : "New people need an invite from the owner."}
          </>
        }
      >
        <Row
          label="Invite a friend"
          icon={<IconPlus size={18} />}
          class="st-action"
          chevron={false}
          disabled={!online}
          onClick={() => setSheet(true)}
        />
        {invites.map((inv) => (
          <div key={inv.id} class="ui-row st-edit">
            <span class="st-edit__text">
              <span class="t-body">Open invite</span>
              <span class="t-foot t-ink2">Expires {expiryDay(inv.expiresAt)}</span>
            </span>
            <Button
              variant="plain"
              small
              loading={busy === inv.id ? "Cancelling…" : false}
              disabled={online ? false : "focusable"}
              aria-label={`Cancel the open invite, expires ${expiryDay(inv.expiresAt)}`}
              onClick={() => void cancel(inv)}
            >
              Cancel
            </Button>
          </div>
        ))}
      </Group>

      <QuietHoursGroup settings={settings} change={change} online={online} />

      <InviteSheet open={sheet} onClose={() => setSheet(false)} />
    </>
  );
}

/* ---- Quiet hours ---- */

/**
 * Friends' alerts only, in the zone of the home airport. No home airport known (nothing pinned and
 * no flight of yours to pick one from): the switch is off and disabled, and the footer says so.
 * Every change saves at once (the toast says when it didn't).
 */
function QuietHoursGroup({
  settings,
  change,
  online,
}: {
  settings: UserSettings;
  change: (patch: Partial<UserSettings>) => Promise<void>;
  online: boolean;
}) {
  const flights = useStore(selectFlights);
  const ready = useAirportsReady();
  const q = settings.quietHours;
  const city = useMemo(() => {
    if (!ready) return null;
    const code = homeAirportOf(
      flights,
      airport,
      settings.homeAirport,
      Math.floor(Date.now() / 1000),
    );
    return code ? (airport(code)?.city ?? null) : null;
  }, [flights, ready, settings.homeAirport]);
  const save = (patch: Partial<typeof q>) => void change({ quietHours: withQuiet(q, patch) });
  return (
    <Group level={2} title="Quiet hours" footer={quietFooter(city)}>
      <Switch
        label="Quiet hours"
        icon={<IconMoon size={18} />}
        checked={q.on && city != null}
        disabled={!online || city == null}
        onChange={(on) => save({ on })}
      />
      {q.on && city != null ? (
        <>
          <TimeRow
            label="From"
            value={q.from}
            disabled={!online}
            onChange={(v) => save({ from: v })}
          />
          <TimeRow label="To" value={q.to} disabled={!online} onChange={(v) => save({ to: v })} />
        </>
      ) : null}
    </Group>
  );
}

/** A label and a native time field, styled as a value chip. */
function TimeRow({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string;
  value: string;
  disabled: boolean;
  onChange: (v: string) => void;
}) {
  return (
    <label class="ui-row fr-time-row">
      <span class="ui-row__label">{label}</span>
      <input
        type="time"
        class="fr-time tnum"
        value={value}
        disabled={disabled}
        onChange={(e) => onChange((e.currentTarget as HTMLInputElement).value)}
      />
    </label>
  );
}

/** One friend in the list: initial disc, name, what they see, and their alert level. */
function FriendRow({ friend }: { friend: Friend }) {
  return (
    <a href={`/settings/friends/${encodeURIComponent(friend.id)}`} class="ui-row fr-row">
      <span class="st-disc fr-disc fr-disc--sm" aria-hidden="true">
        {initialOf(friend.name)}
      </span>
      <span class="st-edit__text">
        <span class="t-body">{friend.name}</span>
        <span class="t-foot t-ink2">{friendSub(friend)}</span>
      </span>
      <IconChevronRight size={14} stroke={2.4} class="ui-row__chev" />
    </a>
  );
}

/* ---- The invite sheet ---- */

async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Opening the sheet makes the invite (or finds the open one: the same link every time). "Share
 * link" is the system share sheet and is left out where the browser has none.
 */
export function InviteSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [invite, setInvite] = useState<FriendInvite | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setInvite(null);
    setProblem(null);
    openFriendInvite()
      .then((inv) => {
        if (alive) setInvite(inv);
      })
      .catch((err: unknown) => {
        if (!alive) return;
        setProblem(
          err instanceof ApiError && err.offline
            ? "Making an invite link needs a connection."
            : "Couldn't make the link. Try again.",
        );
      });
    return () => {
      alive = false;
    };
  }, [open]);

  async function copyLink() {
    if (!invite) return;
    showToast((await copy(invite.url)) ? "Link copied." : "Couldn't copy the link. Try again.");
  }

  async function shareLink() {
    if (!invite) return;
    try {
      await navigator.share({
        title: "Connect on Jetward",
        text: "Connect with me on Jetward.",
        url: invite.url,
      });
    } catch (err) {
      // Closing the sheet is fine; anything else falls back to copying.
      if (!(err instanceof DOMException && err.name === "AbortError")) await copyLink();
    }
  }

  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";
  return (
    <ModalSheet
      open={open}
      title="Invite a friend"
      size="fit"
      cancelLabel={null}
      action={
        <Button variant="plain" small onClick={onClose}>
          Done
        </Button>
      }
      onClose={onClose}
      footer={
        <>
          {canShare ? (
            <Button block disabled={!invite} onClick={() => void shareLink()}>
              Share link
            </Button>
          ) : null}
          <Button
            variant={canShare ? "plain" : "primary"}
            block
            disabled={!invite}
            onClick={() => void copyLink()}
          >
            Copy link
          </Button>
        </>
      }
    >
      <div class="fr-sheet">
        <span class="fr-sheet__icon" aria-hidden="true">
          <IconUsers size={40} stroke={1.75} />
        </span>
        <p class="t-subhead t-ink2 fr-sheet__text">
          Send this to someone who already uses Jetward. When they open it and tap Connect, you see
          each other's flights.
        </p>
        {problem ? (
          <Banner tone="bad" role="alert" title={problem} />
        ) : invite ? (
          <>
            <p class="fr-url t-foot">{invite.url}</p>
            <p class="t-foot t-ink2">Works once · expires {expiryDay(invite.expiresAt)}</p>
          </>
        ) : (
          <p class="t-foot t-ink2" role="status">
            Making your link…
          </p>
        )}
      </div>
    </ModalSheet>
  );
}
