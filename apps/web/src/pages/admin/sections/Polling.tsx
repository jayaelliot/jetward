import { useState } from "preact/hooks";
import { api } from "../../../data/api.ts";
import { Button } from "../../../ui/Button.tsx";
import { errText } from "../helpers.ts";
import { Section } from "../parts.tsx";
import type { Overview } from "../types.ts";

export function Polling({ data, onChange }: { data: Overview; onChange: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function toggle() {
    setBusy(true);
    setErr(null);
    try {
      await api("/api/admin/polling", { body: { paused: !data.pollingPaused } });
      await onChange();
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Section title="Polling">
      <div class="admin-card">
        <div class="admin-row">
          <div>
            <span class={`admin-pill ${data.pollingPaused ? "admin-pill--bad" : "admin-pill--ok"}`}>
              {data.pollingPaused ? "Paused" : "Running"}
            </span>
            <p class="admin-sub t-subhead">
              {data.pollingPaused
                ? "Nothing is being fetched from the flight data providers. Flights keep their last known times."
                : "Flights are checked on their normal schedule."}
            </p>
          </div>
          <Button
            variant={data.pollingPaused ? "primary" : "secondary"}
            small
            disabled={busy}
            aria-pressed={data.pollingPaused}
            onClick={() => void toggle()}
          >
            {data.pollingPaused ? "Resume polling" : "Pause polling"}
          </Button>
        </div>
        {err && <p class="admin-error">{err}</p>}
      </div>
    </Section>
  );
}
