import { useState } from "preact/hooks";
import { api } from "../../../data/api.ts";
import { Button } from "../../../ui/Button.tsx";
import { errText, when } from "../helpers.ts";
import { Section, Table } from "../parts.tsx";
import type { InviteRow, Overview } from "../types.ts";

export function Invites({
  data,
  invites,
  onChange,
}: {
  data: Overview;
  invites: InviteRow[];
  onChange: () => Promise<void>;
}) {
  const [kind, setKind] = useState<"signup" | "reinvite">("signup");
  const [bindUserId, setBindUserId] = useState("");
  const [label, setLabel] = useState("");
  /** "Connect us as friends": ticked by default, sign-up invites only. */
  const [connect, setConnect] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [made, setMade] = useState<{ url: string; expiresAt: number } | null>(null);
  const [copied, setCopied] = useState(false);

  const canCreate = kind === "signup" || bindUserId !== "";

  async function create(e: Event) {
    e.preventDefault();
    if (!canCreate) return;
    setBusy(true);
    setErr(null);
    setCopied(false);
    try {
      const inv = await api<{ url: string; expiresAt: number }>("/api/admin/invites", {
        body: {
          kind,
          ...(kind === "reinvite" ? { bindUserId } : { connect }),
          ...(label.trim() ? { label: label.trim() } : {}),
        },
      });
      setMade(inv);
      setLabel("");
      await onChange();
    } catch (x) {
      setErr(errText(x));
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    if (!made) return;
    try {
      await navigator.clipboard.writeText(made.url);
      setCopied(true);
    } catch {
      setErr("Couldn't copy. Press and hold the link to select it.");
    }
  }

  async function revoke(id: string) {
    setErr(null);
    try {
      await api(`/api/admin/invites/${encodeURIComponent(id)}`, { method: "DELETE" });
      await onChange();
    } catch (x) {
      setErr(errText(x));
    }
  }

  const state = (i: InviteRow) =>
    i.usedAt ? "used" : i.expiresAt <= data.now ? "expired" : "open";

  return (
    <Section title="Invites">
      <div class="admin-card">
        <form class="admin-form" onSubmit={create}>
          <label class="admin-field">
            <span class="admin-field__label t-caps">Type</span>
            <select
              class="admin-input"
              value={kind}
              onChange={(e) =>
                setKind((e.target as HTMLSelectElement).value as "signup" | "reinvite")
              }
            >
              <option value="signup">New friend (sign-up)</option>
              <option value="reinvite">Lost device (re-invite)</option>
            </select>
          </label>
          {kind === "reinvite" && (
            <label class="admin-field">
              <span class="admin-field__label t-caps">Whose account</span>
              <select
                class="admin-input"
                value={bindUserId}
                onChange={(e) => setBindUserId((e.target as HTMLSelectElement).value)}
              >
                <option value="">Choose…</option>
                {data.users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.firstName}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label class="admin-field">
            <span class="admin-field__label t-caps">Note (optional)</span>
            <input
              class="admin-input"
              type="text"
              maxLength={80}
              value={label}
              placeholder="Who it's for"
              onInput={(e) => setLabel((e.target as HTMLInputElement).value)}
            />
          </label>
          {kind === "signup" && (
            <label class="admin-check">
              <input
                type="checkbox"
                checked={connect}
                onChange={(e) => setConnect((e.target as HTMLInputElement).checked)}
              />
              <span>Connect us as friends</span>
            </label>
          )}
          <Button type="submit" small disabled={!canCreate || busy}>
            Create link
          </Button>
        </form>
        {err && <p class="admin-error">{err}</p>}
        {made && (
          <div class="admin-made">
            <p class="t-subhead">
              Send this link once. It works one time and expires {when(made.expiresAt)} (7 days). It
              isn't shown again.
            </p>
            <code class="admin-link">{made.url}</code>
            <Button variant="secondary" small onClick={() => void copy()}>
              {copied ? "Copied" : "Copy link"}
            </Button>
          </div>
        )}
      </div>
      <div class="admin-after">
        {invites.length === 0 ? (
          <p class="admin-empty">No invites yet.</p>
        ) : (
          <Table>
            <thead>
              <tr>
                <th>Type</th>
                <th>For</th>
                <th>Status</th>
                <th>Expires</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {invites.map((i) => {
                const s = state(i);
                return (
                  <tr key={i.id}>
                    <td>
                      {i.kind === "reinvite"
                        ? "Re-invite"
                        : i.kind === "owner"
                          ? "Owner"
                          : "Sign-up"}
                    </td>
                    <td class="wrap">{i.bindName ?? i.label ?? "-"}</td>
                    <td>
                      <span class={`admin-pill ${s === "open" ? "admin-pill--ok" : ""}`}>
                        {s === "used"
                          ? `Used by ${i.usedBy ?? "?"}`
                          : s === "open"
                            ? "Open"
                            : "Expired"}
                      </span>
                    </td>
                    <td>{when(i.expiresAt)}</td>
                    <td>
                      {s === "open" && (
                        <Button variant="plain" small onClick={() => void revoke(i.id)}>
                          Revoke
                        </Button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </div>
    </Section>
  );
}
