import { useState } from "preact/hooks";
import { api } from "../../../data/api.ts";
import { Button } from "../../../ui/Button.tsx";
import { ago, errText, when } from "../helpers.ts";
import { Section } from "../parts.tsx";
import type { Overview } from "../types.ts";

export function Adsb({ data, onChange }: { data: Overview; onChange: () => Promise<void> }) {
  const a = data.adsb;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function reset() {
    setBusy(true);
    setErr(null);
    try {
      await api("/api/admin/adsb/reset", { body: {} });
      await onChange();
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  }
  const trouble = a.fallback || a.failures > 0;
  return (
    <Section title="ADS-B feed (adsb.lol)">
      <div class="admin-card">
        <div class="admin-row">
          <div>
            <span
              class={`admin-pill ${a.fallback ? "admin-pill--bad" : trouble ? "" : "admin-pill--ok"}`}
            >
              {a.fallback ? "Fallback on" : trouble ? "Having trouble" : "Healthy"}
            </span>
            <p class="admin-sub t-subhead">
              Last good answer: {ago(a.lastOkAt, data.now)}. Failures in a row: {a.failures}.
              {a.fallback &&
                ` Fallback since ${when(a.fallbackSince)}: no took-off alerts; arrival checks run twice.`}
            </p>
          </div>
          <Button
            variant="secondary"
            small
            disabled={busy || !trouble}
            onClick={() => void reset()}
          >
            Clear fallback
          </Button>
        </div>
        {err && <p class="admin-error">{err}</p>}
      </div>
    </Section>
  );
}
