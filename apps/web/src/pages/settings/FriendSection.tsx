import { ALERT_LEVELS, alertLevelSub, type FriendAlertLevel } from "@jetward/core";
import { useState } from "preact/hooks";
import { ApiError } from "../../data/api.ts";
import { removeFriend, updateFriend, useFriends } from "../../data/friends.ts";
import { selectOnline, useStore } from "../../data/store.ts";
import { type Friend, initialOf, sinceLabel } from "../../lib/friends-model.ts";
import { navigate } from "../../lib/router.ts";
import { showToast } from "../../lib/toast.ts";
import { Banner } from "../../ui/Banner.tsx";
import { ConfirmDialog } from "../../ui/ConfirmDialog.tsx";
import { Group, Row } from "../../ui/Field.tsx";
import { IconCheck, IconCloudOff } from "../../ui/icons.tsx";
import { Switch } from "../../ui/Segmented.tsx";
import "./Friends.css";

/* ---- Settings › Friends › one friend ---- */

const NEEDS_CONNECTION = "Changing friends needs a connection";

function failToast(err: unknown) {
  showToast(
    err instanceof ApiError && err.offline ? NEEDS_CONNECTION : "Couldn't save that. Try again.",
  );
}

/** What this person can see of you, the alerts you get for them, and removing them. */
export function FriendSection({ id }: { id: string }) {
  const { friends, failed } = useFriends();
  const online = useStore(selectOnline);
  const [confirm, setConfirm] = useState(false);
  const [removing, setRemoving] = useState(false);
  const friend = friends?.find((f) => f.id === id);

  if (friends === null) {
    return (
      <p class="t-subhead t-ink2 st-note" role="status">
        {failed || !online ? "Friends need a connection." : "Loading…"}
      </p>
    );
  }
  if (!friend) {
    return (
      <>
        <p class="t-body t-ink2 st-note">This friend isn't in your list any more.</p>
        <Group>
          <Row label="Back to Friends" href="/settings/friends" />
        </Group>
      </>
    );
  }
  const { name } = friend;

  async function change(patch: { canSeeMe?: boolean; alertLevel?: FriendAlertLevel }) {
    if (!online) return showToast(NEEDS_CONNECTION);
    try {
      await updateFriend(friend as Friend, patch);
    } catch (err) {
      failToast(err);
    }
  }

  async function remove() {
    setRemoving(true);
    try {
      await removeFriend(friend as Friend);
      setConfirm(false);
      navigate("/settings/friends");
    } catch (err) {
      setRemoving(false);
      setConfirm(false);
      failToast(err);
    }
  }

  const removeLine = `You stop seeing each other's flights. ${name} isn't told.`;
  return (
    <>
      <div class="fr-head">
        <span class="st-disc fr-disc fr-disc--lg" aria-hidden="true">
          {initialOf(name)}
        </span>
        <div class="fr-head__text">
          <h2 class="t-title2">{name}</h2>
          <p class="t-foot t-ink2">{sinceLabel(friend.sinceMs)}</p>
        </div>
      </div>

      {online ? null : (
        <Banner
          tone="neutral"
          icon={<IconCloudOff />}
          title={NEEDS_CONNECTION}
          class="fr-banner"
          role="status"
        />
      )}

      <Group
        level={2}
        title="Your flights"
        footer="Upcoming, in the air and the last 7 days. Never your Passport, seats, notes or booking codes."
      >
        <Switch
          label={`${name} can see my flights`}
          checked={friend.theyCanSeeMe}
          disabled={!online}
          onChange={(v) => void change({ canSeeMe: v })}
        />
      </Group>

      <Group level={2} title={`Alerts for ${name}'s flights`}>
        <div role="radiogroup" aria-label={`Alerts for ${name}'s flights`} class="fr-radios">
          {ALERT_LEVELS.map((l) => {
            const on = friend.alertLevel === l.value;
            return (
              // biome-ignore lint/a11y/useSemanticElements: a settings row with a label and a sub line, as the spec asks: radiogroup of radio buttons
              <button
                key={l.value}
                type="button"
                role="radio"
                aria-checked={on}
                aria-disabled={online ? undefined : "true"}
                class="ui-row fr-radio"
                onClick={() => {
                  if (online && !on) void change({ alertLevel: l.value });
                }}
              >
                <span class="st-edit__text">
                  <span class="t-body">{l.label}</span>
                  <span class="t-foot t-ink2">{alertLevelSub(l, name)}</span>
                </span>
                {on ? <IconCheck size={20} stroke={2.4} class="fr-radio__check" /> : null}
              </button>
            );
          })}
        </div>
      </Group>

      <Group footer={removeLine}>
        <Row
          label={`Remove ${name}`}
          destructive
          chevron={false}
          disabled={!online}
          onClick={() => setConfirm(true)}
        />
      </Group>

      <ConfirmDialog
        open={confirm}
        title={`Remove ${name}?`}
        message={removeLine}
        confirmLabel="Remove"
        busy={removing ? "Removing…" : false}
        onCancel={() => setConfirm(false)}
        onConfirm={() => void remove()}
      />
    </>
  );
}
