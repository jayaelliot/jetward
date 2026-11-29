import { normalizeEmail } from "@jetward/core";
import { useState } from "preact/hooks";
import { ApiError, api } from "../../data/api.ts";
import { signOut } from "../../data/auth.ts";
import { clearAll } from "../../data/db.ts";
import { selectOnline, setState, useStore } from "../../data/store.ts";
import { clearMe, saveEmail, useMe } from "../../lib/me.ts";
import { emailErrorText } from "../../lib/platform.ts";
import { navigate } from "../../lib/router.ts";
import { showToast } from "../../lib/toast.ts";
import { Button } from "../../ui/Button.tsx";
import { ConfirmDialog } from "../../ui/ConfirmDialog.tsx";
import { EmailField, Group, Row } from "../../ui/Field.tsx";
import { IconLogOut, IconTrash2, IconTriangleAlert } from "../../ui/icons.tsx";
import { ProfileDisc } from "./ProfileDisc.tsx";

/* ---- Account ---- */

/** My email: the address as a row; tapping it opens a small form in its place. */
function EmailRow() {
  const me = useMe();
  const online = useStore(selectOnline);
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!me) return null;

  async function save(e: Event) {
    e.preventDefault();
    const mail = normalizeEmail(value);
    if (!mail.ok) {
      setError(emailErrorText(mail.error));
      return;
    }
    setBusy(true);
    try {
      await saveEmail(mail.email);
      setEditing(false);
      showToast("Email saved.");
    } catch (err) {
      const code = err instanceof ApiError ? err.code : "";
      setError(
        emailErrorText(code) ??
          (code === "offline"
            ? "Changing your email needs a connection."
            : "Couldn't save that. Try again."),
      );
    } finally {
      setBusy(false);
    }
  }

  if (!editing) {
    return (
      <Row
        label="Email"
        value={me.email ?? "Not set"}
        onClick={() => {
          setValue(me.email ?? "");
          setError(null);
          setEditing(true);
        }}
      />
    );
  }
  return (
    <div class="ui-row st-edit">
      <form class="st-edit__form" onSubmit={save} noValidate>
        <EmailField
          label="Email"
          value={value}
          onValue={(v) => {
            setValue(v);
            if (error) setError(null);
          }}
          error={error ?? undefined}
          hint={
            online
              ? "Friends don't see this. Only the owner can."
              : "Changing it needs a connection."
          }
          autofocus
        />
        <span class="st-edit__actions">
          <Button
            small
            type="submit"
            loading={busy ? "Saving…" : false}
            disabled={online ? false : "focusable"}
          >
            Save
          </Button>
          <Button variant="plain" small disabled={busy} onClick={() => setEditing(false)}>
            Cancel
          </Button>
        </span>
      </form>
    </div>
  );
}

/** Who is signed in: the big initial, the first name and the role, centred on top. */
function AccountHeader() {
  const me = useMe();
  return (
    <div class="st-acct">
      <ProfileDisc me={me} size="lg" />
      <p class="st-acct__name t-title2">{me ? me.firstName : "Loading…"}</p>
      {me ? <span class="st-role t-foot">{me.role === "owner" ? "Owner" : "Member"}</span> : null}
    </div>
  );
}

export function AccountSection() {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function deleteAccount() {
    setBusy(true);
    setError(null);
    try {
      await api("/api/me", { method: "DELETE" });
      await clearAll();
      clearMe();
      setState({ auth: "signed_out", flights: [], alerts: [], lastSyncAt: null, pending: 0 });
      navigate("/");
    } catch (err) {
      setError(
        err instanceof ApiError && err.code === "owner_has_members"
          ? "You're the owner and other people still have accounts. Remove them first."
          : err instanceof ApiError && err.offline
            ? "Deleting your account needs a connection."
            : "Couldn't delete the account. Try again.",
      );
      setBusy(false);
    }
  }

  return (
    <>
      <AccountHeader />
      <Group level={2} title="Sign-in email">
        <EmailRow />
      </Group>
      <Group>
        <Row
          icon={<IconLogOut size={20} />}
          label="Sign out"
          class="st-action"
          chevron={false}
          onClick={() => void signOut().then(() => navigate("/"))}
        />
      </Group>
      <Group footer="Deletes your flights, your alerts and your devices for good.">
        <Row
          icon={<IconTrash2 size={20} />}
          label="Delete account"
          destructive
          chevron={false}
          onClick={() => {
            setError(null);
            setConfirm(true);
          }}
        />
      </Group>
      <ConfirmDialog
        open={confirm}
        title="Delete your account?"
        message={
          <>
            This deletes your account, your flights, your alerts and your devices for good. It can't
            be undone.
            {error ? (
              <span class="st-err" role="alert">
                <IconTriangleAlert /> {error}
              </span>
            ) : null}
          </>
        }
        cancelLabel="Keep my account"
        confirmLabel="Delete everything"
        busy={busy ? "Deleting…" : false}
        onCancel={() => {
          if (!busy) setConfirm(false);
        }}
        onConfirm={() => void deleteAccount()}
      />
    </>
  );
}
