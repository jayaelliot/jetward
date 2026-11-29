import type { AlertGroup, UserSettings } from "@jetward/core";
import { useEffect, useState } from "preact/hooks";
import { ApiError, api } from "../../data/api.ts";
import { type PushStatus, pushStatus } from "../../data/push.ts";
import { showToast } from "../../lib/toast.ts";
import { openPushPrompt, usePushVersion } from "../../lib/ui.ts";
import { Button } from "../../ui/Button.tsx";
import { Group, Row } from "../../ui/Field.tsx";
import { Switch } from "../../ui/Segmented.tsx";

const GROUPS: Array<{ key: AlertGroup; label: string; events: string }> = [
  {
    key: "basics",
    label: "Basics",
    events: "Delay or schedule change of 5 minutes or more, cancelled or diverted, took off",
  },
  { key: "arrival", label: "Arrival", events: "Landed, baggage belt, one hour before arrival" },
  {
    key: "extras",
    label: "Extras",
    events: "Gate or terminal change, inbound aircraft running late",
  },
];

/* ---- Alerts ---- */

export function AlertsSection({
  settings,
  change,
}: {
  settings: UserSettings;
  change: (p: Partial<UserSettings>) => Promise<void>;
}) {
  const version = usePushVersion();
  const [push, setPush] = useState<PushStatus | null>(null);
  const [testing, setTesting] = useState(false);
  useEffect(() => {
    void pushStatus().then(setPush);
  }, [version]);

  async function test() {
    setTesting(true);
    try {
      await api("/api/devices/test", { body: {} });
      showToast("Test alert sent. If nothing arrives, check the device's notification settings.");
    } catch (err) {
      showToast(
        err instanceof ApiError && err.offline
          ? "Sending a test needs a connection."
          : "Couldn't send the test alert.",
      );
    } finally {
      setTesting(false);
    }
  }

  const statusText: Record<PushStatus, string> = {
    on: "Alerts are on for this device.",
    off: "Alerts are off for this device.",
    default: "Alerts aren't turned on yet.",
    denied: "Notifications are blocked for this app in system settings.",
    needs_install: "On iPhone and iPad, alerts need the Home Screen app.",
    unsupported: "This browser can't receive alerts.",
  };

  // The three switches are account-wide choices, so they keep their real state while this device
  // has no alerts; the footer says how the two relate (audit 2026-11-08), rather than dimming
  // switches that still work.
  const off = push != null && push !== "on";
  const footer = (
    <>
      {settings.pushPromptDismissed && off ? "You chose “Not now”, so we won't remind you. " : null}
      {off
        ? push === "unsupported"
          ? "The switches apply on your other devices. "
          : "On this device, the switches take effect once alerts are on. "
        : null}
      The alert log keeps everything, even what you switch off here.
    </>
  );

  return (
    <>
      <Group level={2} title="This device">
        <div class="ui-row st-device">
          <span class={`st-dot st-dot--${push == null ? "wait" : push === "on" ? "on" : "off"}`} />
          <span class="st-device__text">
            <span class="t-body">Alerts</span>
            <span class="t-foot t-ink2" role="status">
              {push ? statusText[push] : "Checking…"}
            </span>
          </span>
          {push && push !== "on" && push !== "unsupported" ? (
            <Button small onClick={openPushPrompt}>
              {push === "default" || push === "off" ? "Turn on" : "How to fix this"}
            </Button>
          ) : null}
        </div>
      </Group>
      <Group level={2} title="Alert me about" footer={footer}>
        {GROUPS.map((g) => (
          <Switch
            key={g.key}
            label={g.label}
            description={g.events}
            checked={settings.alertGroups[g.key]}
            onChange={(v) => void change({ alertGroups: { ...settings.alertGroups, [g.key]: v } })}
          />
        ))}
      </Group>
      <Group>
        <Row label="Alert log" href="/alerts" />
        <Row
          label="Send a test alert"
          class="st-action"
          chevron={false}
          value={testing ? "Sending…" : undefined}
          onClick={() => {
            if (!testing) void test();
          }}
        />
      </Group>
    </>
  );
}
