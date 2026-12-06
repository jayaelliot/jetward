import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { ApiError } from "../data/api.ts";
import { inviteInfo, registerPasskey, signIn } from "../data/auth.ts";
import { connectWithInvite } from "../data/friends.ts";
import { selectAuth, selectOnline, useStore } from "../data/store.ts";
import { syncNow } from "../data/sync.ts";
import { friendsErrorText, initialOf } from "../lib/friends-model.ts";
import { checkInviteForm } from "../lib/invite-form.ts";
import { refreshMe } from "../lib/me.ts";
import {
  emailErrorText,
  invitePasskeyLabel,
  isInstalled,
  passkeyError,
  platform,
} from "../lib/platform.ts";
import { navigate } from "../lib/router.ts";
import { AuthFrame } from "../shell/AuthFrame.tsx";
import { ZoomNote } from "../shell/ZoomNote.tsx";
import { Banner } from "../ui/Banner.tsx";
import { Button } from "../ui/Button.tsx";
import { EmailField, TextField } from "../ui/Field.tsx";
import { IconCloudOff, IconMark, IconShare } from "../ui/icons.tsx";
import "./settings/Friends.css";

type Phase = "loading" | "invalid" | "ready" | "working" | "done";
type FriendState = "ready" | "own" | "connected";

/** This browser can make passkeys at all (Safari on iOS 16+ and macOS 13+ can). */
const canPasskey = () => typeof window !== "undefined" && "PublicKeyCredential" in window;

/**
 * Invite page: name, create a passkey, then the install steps.
 * Works signed out. Every state shares the welcome frame.
 */
export function Invite({ token }: { token: string }) {
  const auth = useStore(selectAuth);
  const online = useStore(selectOnline);
  const [phase, setPhase] = useState<Phase>("loading");
  const [kind, setKind] = useState<string | undefined>();
  const [known, setKnown] = useState<string | undefined>();
  const [name, setName] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [emailError, setEmailError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  /** Friend invite: where the viewer stands with the inviter. */
  const [friendState, setFriendState] = useState<FriendState>("ready");
  /** The first name of the inviter when this sign-up connected the two as friends. */
  const [connectedWith, setConnectedWith] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    inviteInfo(token)
      .then((r) => {
        if (!alive) return;
        // A spent friend invite still says what kind it was: a signed-in person opening it gets
        // the invite error, not "You're already signed in".
        if (r.kind === "friend") setKind(r.kind);
        if (!r.valid) return setPhase("invalid");
        setKind(r.kind);
        setKnown(r.firstName);
        setFriendState(r.state ?? "ready");
        setPhase("ready");
      })
      .catch((err: { status?: number }) => {
        if (!alive) return;
        if (err?.status === 0) setOffline(true);
        setPhase("invalid");
      });
    return () => {
      alive = false;
    };
  }, [token]);

  // A friend invite reads differently signed in and signed out ("own", "connected"), so look
  // again once signing in has finished. Other kinds are spent by signing in and must not.
  useEffect(() => {
    if (kind !== "friend" || auth !== "signed_in") return;
    let alive = true;
    inviteInfo(token)
      .then((r) => {
        if (!alive) return;
        if (!r.valid) return setPhase((p) => (p === "done" ? p : "invalid"));
        setFriendState(r.state ?? "ready");
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [kind, auth, token]);

  async function create(e: Event) {
    e.preventDefault();
    // Checked here first, so a typo doesn't cost a trip to the passkey prompt.
    const check = checkInviteForm(kind === "reinvite", name, email);
    if (!check.value) {
      setNameError(check.nameError);
      setEmailError(check.emailError);
      return;
    }
    setNameError(null);
    setEmailError(null);
    setError(null);
    setPhase("working");
    try {
      const done = await registerPasskey({
        inviteToken: token,
        ...check.value,
        label: invitePasskeyLabel(navigator.userAgent, navigator.maxTouchPoints),
      });
      setConnectedWith(done.connectedWith);
      void refreshMe();
      void syncNow();
      setPhase("done");
    } catch (err) {
      // An email problem belongs on the email field; everything else goes in the banner.
      const code = (err as { code?: unknown } | null)?.code;
      if (emailErrorText(code)) setEmailError(passkeyError(err));
      else setError(passkeyError(err));
      setPhase("ready");
    }
  }

  const friend = kind === "friend" && phase === "ready";
  const alreadyIn =
    auth === "signed_in" && phase !== "done" && phase !== "working" && kind !== "friend";
  const reinvite = kind === "reinvite";

  let body: ComponentChildren;
  if (friend) {
    body = (
      <FriendAccept
        token={token}
        name={known ?? ""}
        state={friendState}
        signedIn={auth === "signed_in"}
        online={online}
        onExpired={() => setPhase("invalid")}
      />
    );
  } else if (alreadyIn) {
    body = (
      <>
        <h1 class="t-title1">You're already signed in</h1>
        <p class="au-sub t-subhead">
          This invite is for creating an account. Sign out first if you want to use it on this
          device.
        </p>
        <div class="au-actions">
          <a class="ui-btn ui-btn--primary ui-btn--block" href="/">
            Go to your flights
          </a>
        </div>
      </>
    );
  } else if (phase === "loading") {
    body = (
      <div class="au-skel" role="status">
        <span class="vh">Checking your invite…</span>
        <span class="au-skel__bar" style={{ width: "58%" }} aria-hidden="true" />
        <span class="au-skel__bar" style={{ width: "82%" }} aria-hidden="true" />
        <span class="au-skel__bar" style={{ width: "70%" }} aria-hidden="true" />
      </div>
    );
  } else if (phase === "invalid") {
    body = (
      <>
        <h1 class="t-title1">{offline ? "You're offline" : "This invite doesn't work"}</h1>
        <p class="au-sub t-subhead">
          {offline
            ? "Connect to the internet and open the link again."
            : "This invite has expired or was already used. Ask for a new one."}
        </p>
        <div class="au-actions">
          <a class="ui-btn ui-btn--secondary ui-btn--block" href="/">
            Back
          </a>
        </div>
      </>
    );
  } else if (phase === "done") {
    body = <InstallSteps name={reinvite ? known : name.trim()} connectedWith={connectedWith} />;
  } else {
    const unsupported = !canPasskey();
    const noNet = !online;
    body = (
      <form class="au-form" onSubmit={create} noValidate>
        <h1 class="t-title1">{reinvite && known ? `Welcome back, ${known}` : "You're invited"}</h1>
        <p class="au-sub t-subhead">
          {reinvite
            ? "Create a new passkey to get back into your account. Your flights and settings are still here."
            : "Jetward signs you in with a passkey, so there is no password. Your device will ask for Face ID, Touch ID or its passcode."}
        </p>
        {reinvite ? null : (
          <TextField
            label="Your first name"
            value={name}
            onValue={(v) => {
              setName(v);
              if (nameError) setNameError(null);
            }}
            error={nameError ?? undefined}
            hint="Friends see this on shared flights."
            autocomplete="given-name"
            maxLength={40}
          />
        )}
        {reinvite ? null : (
          <EmailField
            label="Your email"
            value={email}
            onValue={(v) => {
              setEmail(v);
              if (emailError) setEmailError(null);
            }}
            error={emailError ?? undefined}
            hint="Friends don't see this. Only the owner can."
          />
        )}
        {error ? (
          <Banner tone="bad" role="alert" title={error} class="au-banner" />
        ) : unsupported ? (
          <Banner tone="bad" title="This browser can't create passkeys" class="au-banner">
            Open the invite link in Safari.
          </Banner>
        ) : noNet ? (
          <Banner
            tone="neutral"
            icon={<IconCloudOff />}
            title="Creating a passkey needs a connection"
            class="au-banner"
          />
        ) : null}
        <ZoomNote installed={isInstalled()} />
        <div class="au-actions">
          <Button
            type="submit"
            block
            loading={phase === "working" ? "Waiting for your passkey…" : false}
            disabled={unsupported ? true : noNet ? "focusable" : false}
          >
            Create passkey
          </Button>
        </div>
      </form>
    );
  }

  return (
    <AuthFrame label="Invite">
      <div class="au-body">
        {friend && known ? (
          <span class="st-disc fr-disc fr-disc--lg au-mark" aria-hidden="true">
            {initialOf(known)}
          </span>
        ) : (
          <IconMark size={56} class="au-mark" />
        )}
        {body}
      </div>
    </AuthFrame>
  );
}

/**
 * Accepting a friend invite: sign in first if needed, then "Connect with Ada".
 * The other states are the result of connecting, an invite that is your own, and one you are
 * already connected through.
 */
function FriendAccept({
  token,
  name,
  state,
  signedIn,
  online,
  onExpired,
}: {
  token: string;
  name: string;
  state: FriendState;
  signedIn: boolean;
  online: boolean;
  onExpired: () => void;
}) {
  const [step, setStep] = useState<"idle" | "working" | "connected">("idle");
  const [error, setError] = useState<string | null>(null);
  const goHome = () => navigate("/");

  async function signInHere() {
    setStep("working");
    setError(null);
    try {
      await signIn();
      void refreshMe();
      void syncNow();
    } catch (err) {
      const code = (err as { code?: unknown } | null)?.code;
      setError(
        err instanceof ApiError && err.offline
          ? "Signing in needs a connection."
          : code === "ERROR_CEREMONY_ABORTED" ||
              (err instanceof Error && /NotAllowed|Abort/.test(err.name))
            ? "No passkey was used. Try again."
            : passkeyError(err),
      );
    }
    setStep("idle");
  }

  async function connect() {
    setStep("working");
    setError(null);
    try {
      await connectWithInvite(token);
      setStep("connected");
    } catch (err) {
      const e = err instanceof ApiError ? err : null;
      if (e?.code === "invite_invalid") return onExpired();
      setError(friendsErrorText(e?.code ?? "", e?.offline ?? false));
      setStep("idle");
    }
  }

  if (step === "connected") {
    return (
      <>
        <h1 class="t-title1">You and {name} are connected</h1>
        <p class="au-sub t-subhead">
          You see each other's flights. You can change this any time in Settings › Friends.
        </p>
        <div class="au-actions">
          <Button block onClick={goHome}>
            Go to Flights
          </Button>
        </div>
      </>
    );
  }
  if (!signedIn) {
    return (
      <>
        <h1 class="t-title1">Sign in to connect with {name}</h1>
        <p class="au-sub t-subhead">
          Connect to see each other's flights and get an alert when {name} lands.
        </p>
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
        <div class="au-actions">
          <Button
            block
            onClick={() => void signInHere()}
            loading={step === "working" ? "Signing in…" : false}
            disabled={online ? false : "focusable"}
          >
            Sign in with passkey
          </Button>
        </div>
        <p class="au-note t-foot">New here? Ask the owner for an invite link.</p>
      </>
    );
  }
  if (state === "own") {
    return (
      <>
        <h1 class="t-title1">This is your own invite</h1>
        <p class="au-sub t-subhead">Send it to a friend.</p>
        <div class="au-actions">
          <Button variant="secondary" block onClick={goHome}>
            Go to Flights
          </Button>
        </div>
      </>
    );
  }
  if (state === "connected") {
    return (
      <>
        <h1 class="t-title1">You and {name} are already connected</h1>
        <p class="au-sub t-subhead">You can change what you share in Settings › Friends.</p>
        <div class="au-actions">
          <Button block onClick={goHome}>
            Go to Flights
          </Button>
        </div>
      </>
    );
  }
  return (
    <>
      <h1 class="t-title1">{name} invited you</h1>
      <p class="au-sub t-subhead">
        Connect to see each other's flights and get an alert when {name} lands. You can change this
        any time in Settings › Friends.
      </p>
      {error ? (
        <Banner tone="bad" role="alert" title={error} class="au-banner" />
      ) : !online ? (
        <Banner
          tone="neutral"
          icon={<IconCloudOff />}
          title="Connecting needs a connection"
          class="au-banner"
        />
      ) : null}
      <div class="au-actions">
        <Button
          block
          onClick={() => void connect()}
          loading={step === "working" ? "Connecting…" : false}
          disabled={online ? false : "focusable"}
        >
          Connect with {name}
        </Button>
        <Button variant="plain" block onClick={goHome} disabled={step === "working"}>
          Not now
        </Button>
      </div>
    </>
  );
}

const IOS_STEPS = [
  <>
    Tap Share <IconShare class="au-steps__icon" /> in Safari's toolbar.
  </>,
  "Scroll down and tap Add to Home Screen, then Add.",
  "Open Jetward from your Home Screen and sign in with your passkey.",
];
const MAC_STEPS = [
  "In Safari, choose File, then Add to Dock.",
  "Open Jetward from the Dock and sign in with your passkey.",
];

function InstallSteps({
  name,
  connectedWith,
}: {
  name: string | undefined;
  connectedWith: string | null;
}) {
  const p = platform();
  const installed = isInstalled();
  function finish() {
    navigate("/");
  }
  const steps = p === "ios" ? IOS_STEPS : p === "mac" ? MAC_STEPS : null;
  return (
    <>
      <h1 class="t-title1">{name ? `You're in, ${name}` : "You're in"}</h1>
      {connectedWith ? (
        <p class="au-sub t-subhead">You and {connectedWith} are connected.</p>
      ) : null}
      {installed ? (
        <>
          <p class="au-sub t-subhead">Your passkey is saved. You're all set.</p>
          <div class="au-actions">
            <Button block onClick={finish}>
              Go to your flights
            </Button>
          </div>
        </>
      ) : (
        <>
          <p class="au-sub t-subhead">
            Last step: put Jetward on {p === "mac" ? "your Dock" : "your Home Screen"}, so it opens
            like an app and can send alerts.
          </p>
          {steps ? (
            <ol class="au-steps t-subhead">
              {steps.map((step, i) => (
                <li key={i}>
                  <span class="au-steps__n t-caption" aria-hidden="true">
                    {i + 1}
                  </span>
                  <span>{step}</span>
                </li>
              ))}
            </ol>
          ) : (
            <p class="au-sub t-subhead">
              Use your browser's menu to install it as an app, or just keep using it here.
            </p>
          )}
          <div class="au-actions">
            <Button variant="secondary" block onClick={finish}>
              Continue in the browser for now
            </Button>
          </div>
        </>
      )}
    </>
  );
}
