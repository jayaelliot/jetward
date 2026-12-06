import { useState } from "preact/hooks";
import { signIn } from "../data/auth.ts";
import { selectOnline, useStore } from "../data/store.ts";
import { syncNow } from "../data/sync.ts";
import { refreshMe } from "../lib/me.ts";
import { isInstalled, passkeyError, platform } from "../lib/platform.ts";
import { AuthFrame } from "../shell/AuthFrame.tsx";
import { ZoomNote } from "../shell/ZoomNote.tsx";
import { Banner } from "../ui/Banner.tsx";
import { Button } from "../ui/Button.tsx";
import { IconCloudOff, IconMark } from "../ui/icons.tsx";

/** Plain-words message for a failed sign-in: cancelled, offline, otherwise as for sign-up. */
function signInError(err: unknown): string {
  const name = err instanceof Error ? err.name : "";
  const code = (err as { code?: unknown } | null)?.code;
  if (name === "NotAllowedError" || name === "AbortError" || code === "ERROR_CEREMONY_ABORTED")
    return "No passkey was used. Try again.";
  if (code === "offline") return "Signing in needs a connection.";
  return passkeyError(err);
}

/**
 * Shown when signed out. Passkey sign-in, where to get an account, and, on
 * iPhone and Mac outside the installed app, why to install first.
 */
export function Welcome() {
  const online = useStore(selectOnline);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const installed = isInstalled();
  const p = platform();

  async function go() {
    setBusy(true);
    setError(null);
    try {
      await signIn();
      void refreshMe();
      void syncNow();
    } catch (err) {
      setError(signInError(err));
      setBusy(false);
    }
  }

  return (
    <AuthFrame label="Sign in">
      <div class="au-body">
        <IconMark size={56} class="au-mark" />
        <h1 class="t-title1">Jetward</h1>
        <p class="au-sub t-subhead">Track your flights with friends. Private, by invite.</p>
        {error ? (
          <Banner tone="bad" role="alert" title={error} class="au-banner" />
        ) : !online ? (
          <Banner
            tone="neutral"
            icon={<IconCloudOff />}
            title="Signing in needs a connection"
            class="au-banner"
          />
        ) : null}
        <ZoomNote installed={installed} />
        <div class="au-actions">
          <Button
            block
            onClick={() => void go()}
            loading={busy ? "Signing in…" : false}
            disabled={online ? false : "focusable"}
          >
            Sign in with passkey
          </Button>
        </div>
        {!installed && p !== "other" ? (
          <p class="au-note t-foot">
            {p === "ios"
              ? "On iPhone or iPad, install Jetward first: in Safari tap Share, then Add to Home Screen, and open it from there. Alerts only work in the installed app."
              : "On a Mac, you can add it to your Dock: in Safari choose File, then Add to Dock."}
          </p>
        ) : null}
        <p class="au-note t-foot">New here? Ask the owner for an invite link.</p>
      </div>
    </AuthFrame>
  );
}
