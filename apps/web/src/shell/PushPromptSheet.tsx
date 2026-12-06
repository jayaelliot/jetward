import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { enablePush, type PushStatus, pushStatus } from "../data/push.ts";
import { updateSettings, useSettings } from "../lib/me.ts";
import { showToast } from "../lib/toast.ts";
import { bumpPushStatus } from "../lib/ui.ts";
import { Button } from "../ui/Button.tsx";
import { IconBell, IconNavigation, IconPlaneLanding, IconPlaneTakeoff } from "../ui/icons.tsx";
import { ModalSheet } from "../ui/ModalSheet.tsx";
import "./PushPromptSheet.css";

const REASONS = [
  { icon: <IconPlaneTakeoff />, text: "Delays, cancellations and take-off" },
  { icon: <IconPlaneLanding />, text: "Landing and baggage belt" },
  { icon: <IconNavigation />, text: "Gate changes" },
] as const;

const INSTALL_STEPS = [
  "In Safari, tap Share, then Add to Home Screen.",
  "Open Jetward from your Home Screen and sign in with your passkey.",
  "Turn alerts on in Settings.",
] as const;

/**
 * The one soft explanation before the system permission prompt: a
 * fit-content modal. The bell disc, the heading and the reasons stay on screen until the user
 * chooses; "Turn on alerts" is what calls `enablePush()` (iOS only allows it from a tap).
 * A backdrop tap or Escape closes it without marking it dismissed; "Not now" marks it.
 */
export function PushPromptSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [status, setStatus] = useState<PushStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const settings = useSettings();

  useEffect(() => {
    if (!open) return;
    setStatus(null);
    void pushStatus().then(setStatus);
  }, [open]);

  async function turnOn() {
    setBusy(true);
    try {
      const st = await enablePush();
      bumpPushStatus();
      if (st === "on") {
        if (settings.pushPromptDismissed) void updateSettings({ pushPromptDismissed: false });
        showToast("Alerts are on for this device.");
      } else if (st === "denied") {
        showToast("Alerts stay off: notifications are blocked in system settings.");
      }
    } catch {
      showToast("Couldn't turn alerts on. Try again from Settings.");
    } finally {
      setBusy(false);
      onClose();
    }
  }

  function notNow() {
    void updateSettings({ pushPromptDismissed: true });
    onClose();
  }

  let title = "Get alerts for your flights";
  let body: ComponentChildren;
  let footer: ComponentChildren;
  if (status === "needs_install") {
    title = "Alerts need the Home Screen app";
    body = (
      <>
        <p class="pp-text t-body">On iPhone and iPad, alerts only work from the Home Screen app.</p>
        <ol class="pp-steps t-body">
          {INSTALL_STEPS.map((s, i) => (
            <li key={s}>
              <span class="pp-steps__n t-caption" aria-hidden="true">
                {i + 1}
              </span>
              <span>{s}</span>
            </li>
          ))}
        </ol>
      </>
    );
    footer = (
      <Button block onClick={onClose}>
        OK
      </Button>
    );
  } else if (status === "denied") {
    title = "Alerts are blocked";
    body = (
      <p class="pp-text t-body">
        Notifications are off for Jetward. Turn them on in Settings › Notifications.
      </p>
    );
    footer = (
      <Button block onClick={onClose}>
        OK
      </Button>
    );
  } else if (status === "unsupported") {
    title = "Alerts aren't available here";
    body = (
      <p class="pp-text t-body">
        This browser can't receive alerts. Try the Home Screen app or Safari.
      </p>
    );
    footer = (
      <Button block onClick={onClose}>
        OK
      </Button>
    );
  } else {
    body = (
      <>
        <ul class="pp-reasons">
          {REASONS.map((r) => (
            <li key={r.text} class="t-body">
              <span class="pp-reasons__icon">{r.icon}</span>
              <span>{r.text}</span>
            </li>
          ))}
        </ul>
        <p class="pp-note t-foot">You can change this any time in Settings.</p>
      </>
    );
    footer = (
      <>
        <Button block onClick={() => void turnOn()} loading={busy ? "Turning on…" : false}>
          Turn on alerts
        </Button>
        <Button variant="plain" block onClick={notNow} disabled={busy}>
          Not now
        </Button>
      </>
    );
  }

  return (
    <ModalSheet
      open={open}
      title={title}
      size="fit"
      cancelLabel={null}
      titleHidden
      onClose={onClose}
      footer={footer}
    >
      <div class="pp">
        <span class="pp-disc" aria-hidden="true">
          <IconBell size={28} stroke={1.75} />
        </span>
        <p class="pp-title t-title2" aria-hidden="true">
          {title}
        </p>
        {body}
      </div>
    </ModalSheet>
  );
}
