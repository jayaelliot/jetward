import { useId, useState } from "preact/hooks";
import { ApiError, api } from "../../data/api.ts";
import { registerPasskey } from "../../data/auth.ts";
import { addPasskeyError } from "../../lib/errors.ts";
import { dateLabel } from "../../lib/format.ts";
import { refreshMe, useMe } from "../../lib/me.ts";
import { userAgentLabel } from "../../lib/platform.ts";
import { showToast } from "../../lib/toast.ts";
import { Banner } from "../../ui/Banner.tsx";
import { Button } from "../../ui/Button.tsx";
import { ConfirmDialog } from "../../ui/ConfirmDialog.tsx";
import { Group, Row } from "../../ui/Field.tsx";
import { IconKeyRound, IconPlus } from "../../ui/icons.tsx";

const dayOf = (sec: number) => new Date(sec * 1000).toLocaleDateString("en-CA");

/* ---- Passkeys ---- */

async function addPasskey(): Promise<boolean> {
  try {
    await registerPasskey({ label: userAgentLabel(navigator.userAgent) });
    await refreshMe();
    showToast("Passkey added.");
    return true;
  } catch (err) {
    // The "already registered" text is long: give it time to read (the default is 4 s).
    showToast(addPasskeyError(err), undefined, 9000);
    return false;
  }
}

/**
 * The nudge for a second passkey: on the Settings list and on the Passkeys page. On its own (the
 * list) it keeps its own busy state; on the Passkeys page it shares the page's.
 */
export function PasskeyNudge({ busy: shared, onAdd }: { busy?: boolean; onAdd?: () => void }) {
  const [own, setOwn] = useState(false);
  const busy = shared ?? own;
  function add() {
    if (onAdd) return onAdd();
    setOwn(true);
    void addPasskey().finally(() => setOwn(false));
  }
  return (
    <Banner
      tone="neutral"
      icon={<IconKeyRound />}
      title="Add a second passkey"
      action={busy ? undefined : { label: "Add a passkey", onClick: add }}
      class="st-banner"
    >
      With one passkey, losing that device locks you out until the owner sends a new invite. A
      second one, on another device or in a password manager, avoids that.
    </Banner>
  );
}

export function PasskeysSection() {
  const me = useMe();
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const onlyId = useId();
  if (!me) return null;
  const only = me.passkeys.length <= 1;

  async function remove(id: string) {
    try {
      await api(`/api/me/passkeys/${id}`, { method: "DELETE" });
      setRemoving(null);
      await refreshMe();
    } catch (err) {
      setRemoving(null);
      showToast(
        err instanceof ApiError && err.code === "last_passkey"
          ? "You can't delete your only passkey."
          : "Couldn't delete that passkey. Try again.",
      );
    }
  }

  function add() {
    setBusy(true);
    void addPasskey().finally(() => setBusy(false));
  }

  return (
    <div class="st-sec">
      {me.suggestSecondPasskey ? <PasskeyNudge busy={busy} onAdd={add} /> : null}
      <Group
        level={2}
        title="Your passkeys"
        footer={only ? <span id={onlyId}>You need at least one passkey.</span> : undefined}
      >
        {me.passkeys.map((p) => (
          <div key={p.id} class="ui-row ui-row--icon st-edit">
            <span class="ui-row__icon">
              <IconKeyRound size={20} />
            </span>
            <span class="st-edit__text">
              <span class="t-body">{p.label ?? "Passkey"}</span>
              <span class="t-foot t-ink2">
                Added {dateLabel(dayOf(p.createdAt))}
                {p.lastUsedAt ? `, last used ${dateLabel(dayOf(p.lastUsedAt))}` : ""}
              </span>
            </span>
            <Button
              variant="destructive"
              small
              disabled={only ? "focusable" : false}
              aria-describedby={only ? onlyId : undefined}
              aria-label={`Remove passkey ${p.label ?? ""}`.trim()}
              onClick={() => setRemoving(p.id)}
            >
              Remove
            </Button>
          </div>
        ))}
        <Row
          icon={<IconPlus size={20} />}
          label="Add a passkey"
          class="st-action"
          chevron={false}
          value={busy ? "Adding…" : undefined}
          onClick={() => {
            if (!busy) add();
          }}
        />
      </Group>
      <ConfirmDialog
        open={removing != null}
        title="Remove this passkey?"
        message="You won't be able to sign in with it any more."
        cancelLabel="Keep"
        confirmLabel="Remove"
        onCancel={() => setRemoving(null)}
        onConfirm={() => removing && void remove(removing)}
      />
    </div>
  );
}
