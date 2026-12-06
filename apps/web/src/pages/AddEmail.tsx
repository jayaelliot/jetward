import { normalizeEmail } from "@jetward/core";
import { useState } from "preact/hooks";
import { ApiError } from "../data/api.ts";
import { selectOnline, useStore } from "../data/store.ts";
import { saveEmail } from "../lib/me.ts";
import { emailErrorText } from "../lib/platform.ts";
import { AuthFrame } from "../shell/AuthFrame.tsx";
import { Banner } from "../ui/Banner.tsx";
import { Button } from "../ui/Button.tsx";
import { EmailField } from "../ui/Field.tsx";
import { IconCloudOff, IconMark } from "../ui/icons.tsx";

/**
 * Shown once, before the app, to a signed-in account that has no email yet (an account
 * created before emails were collected). It can't be skipped. Saving needs a connection. Nothing is ever sent to the address.
 */
export function AddEmail() {
  const online = useStore(selectOnline);
  const [email, setEmail] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save(e: Event) {
    e.preventDefault();
    const mail = normalizeEmail(email);
    if (!mail.ok) {
      setFieldError(emailErrorText(mail.error));
      return;
    }
    setFieldError(null);
    setError(null);
    setBusy(true);
    try {
      await saveEmail(mail.email); // the app shell takes over once the account has an email
    } catch (err) {
      const code = err instanceof ApiError ? err.code : "";
      const text = emailErrorText(code);
      if (text) setFieldError(text);
      else
        setError(
          code === "offline"
            ? "You're offline. Connect and try again."
            : code === "rate_limited"
              ? "Too many tries. Wait a few minutes and try again."
              : "That didn't work. Try again.",
        );
      setBusy(false);
    }
  }

  return (
    <AuthFrame label="Add your email">
      <div class="au-body">
        <IconMark size={56} class="au-mark" />
        <form class="au-form" onSubmit={save} noValidate>
          <h1 class="t-title1">Add your email</h1>
          <p class="au-sub t-subhead">
            Every account needs one now. Friends don't see it. Only the owner can.
          </p>
          <EmailField
            label="Your email"
            value={email}
            onValue={(v) => {
              setEmail(v);
              if (fieldError) setFieldError(null);
            }}
            error={fieldError ?? undefined}
          />
          {error ? (
            <Banner tone="bad" role="alert" title={error} class="au-banner" />
          ) : !online ? (
            <Banner
              tone="neutral"
              icon={<IconCloudOff />}
              title="Saving your email needs a connection"
              class="au-banner"
            />
          ) : null}
          <div class="au-actions">
            <Button
              type="submit"
              block
              loading={busy ? "Saving…" : false}
              disabled={online ? false : "focusable"}
            >
              Save email
            </Button>
          </div>
        </form>
      </div>
    </AuthFrame>
  );
}
