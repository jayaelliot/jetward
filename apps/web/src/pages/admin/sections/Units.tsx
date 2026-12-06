import { useState } from "preact/hooks";
import { api } from "../../../data/api.ts";
import { Button } from "../../../ui/Button.tsx";
import { errText } from "../helpers.ts";
import { Section, Table } from "../parts.tsx";
import type { Overview } from "../types.ts";

const MODE_TEXT: Record<Overview["budget"]["mode"], string> = {
  normal: "Normal",
  lean: "Lean (90% used: fewer checks)",
  emergency: "Emergency (limit reached: only flights leaving within 3 h)",
};

export function Units({ data, onChange }: { data: Overview; onChange: () => Promise<void> }) {
  const b = data.budget;
  const [limit, setLimit] = useState(String(b.limit));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const pct = Math.min(100, Math.round(b.pct * 100));
  const parsed = Number(limit);
  const valid = limit.trim() !== "" && Number.isInteger(parsed) && parsed >= 0;

  async function save(e: Event) {
    e.preventDefault();
    if (!valid) return;
    setBusy(true);
    setErr(null);
    try {
      await api("/api/admin/budget", { body: { limit: parsed } });
      await onChange();
    } catch (x) {
      setErr(errText(x));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section title={`AeroDataBox units, ${b.period}`}>
      <div class="admin-card">
        <dl class="admin-stats">
          <div class="admin-stat">
            <dt>Used</dt>
            <dd>{b.used}</dd>
          </div>
          <div class="admin-stat">
            <dt>Left</dt>
            <dd>{b.left}</dd>
          </div>
          <div class="admin-stat">
            <dt>Limit</dt>
            <dd>{b.limit}</dd>
          </div>
        </dl>
        <div
          class={`admin-meter${b.pct >= 0.9 ? " admin-meter--high" : ""}`}
          role="progressbar"
          aria-valuenow={pct}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Units used this month"
        >
          <span style={`width:${pct}%`} />
        </div>
        <p class="t-subhead">
          Mode: <strong>{MODE_TEXT[b.mode]}</strong>
        </p>
        <form class="admin-form" onSubmit={save}>
          <label class="admin-field">
            <span class="admin-field__label t-caps">Monthly unit limit</span>
            <input
              class="admin-input"
              type="number"
              inputMode="numeric"
              min={0}
              step={1}
              value={limit}
              onInput={(e) => setLimit((e.target as HTMLInputElement).value)}
            />
            <span class="admin-field__hint t-foot">Change this only if the plan changes.</span>
          </label>
          <Button type="submit" small disabled={!valid || busy}>
            Save limit
          </Button>
        </form>
        {err && <p class="admin-error">{err}</p>}
      </div>
      <div class="admin-after">
        {data.perUser.length === 0 ? (
          <p class="admin-empty">No units used by anyone yet this month.</p>
        ) : (
          <Table>
            <thead>
              <tr>
                <th>Who</th>
                <th class="num">Units</th>
                <th class="num">Calls</th>
              </tr>
            </thead>
            <tbody>
              {data.perUser.map((u) => (
                <tr key={u.userId}>
                  <td>{u.firstName}</td>
                  <td class="num">{u.units}</td>
                  <td class="num">{u.calls}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </div>
    </Section>
  );
}
