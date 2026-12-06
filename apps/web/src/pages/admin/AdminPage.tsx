import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useState } from "preact/hooks";
import { ApiError, api } from "../../data/api.ts";
import { Page } from "../../shell/Page.tsx";
import { Button } from "../../ui/Button.tsx";
import { errText } from "./helpers.ts";
import { NotOwner } from "./NotOwner.tsx";
import { Section } from "./parts.tsx";
import { Adsb } from "./sections/Adsb.tsx";
import { Invites } from "./sections/Invites.tsx";
import { Polling } from "./sections/Polling.tsx";
import {
  DevicesTable,
  ErrorTable,
  FailingTable,
  Notices,
  PollTable,
  UsersTable,
} from "./sections/Tables.tsx";
import { Units } from "./sections/Units.tsx";
import type { InviteRow, Overview } from "./types.ts";

/** Admin page, owner only. Everything here comes from /api/admin/*. */

/** Admin sits on the Settings tab, pushed from Settings › About. */
export function AdminFrame({ children }: { children: ComponentChildren }) {
  return (
    <Page title="Admin" back={{ label: "Back to Settings", fallback: "/settings" }} wide>
      {children}
    </Page>
  );
}

export function AdminPage() {
  const [data, setData] = useState<Overview | null>(null);
  const [invites, setInvites] = useState<InviteRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState(false);

  const load = useCallback(async () => {
    try {
      const [o, i] = await Promise.all([
        api<Overview>("/api/admin/overview"),
        api<{ invites: InviteRow[] }>("/api/admin/invites"),
      ]);
      setData(o);
      setInvites(i.invites);
      setError(null);
    } catch (e) {
      if (e instanceof ApiError && (e.status === 403 || e.status === 401)) setForbidden(true);
      else setError(errText(e));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (forbidden) {
    return (
      <AdminFrame>
        <NotOwner />
      </AdminFrame>
    );
  }

  return (
    <AdminFrame>
      <div class="admin-row">
        <p class="admin-intro t-body t-ink2">Usage, polling health, push health and invites.</p>
        <Button variant="secondary" small onClick={() => void load()}>
          Refresh
        </Button>
      </div>
      {error && <p class="admin-error t-subhead">{error}</p>}
      {!data ? (
        <p class="t-body t-ink2">{error ? "" : "Loading…"}</p>
      ) : (
        <>
          <Polling data={data} onChange={load} />
          <Units data={data} onChange={load} />
          <Adsb data={data} onChange={load} />
          <Invites data={data} invites={invites} onChange={load} />
          <Section title="Devices and push health">
            <DevicesTable data={data} />
          </Section>
          <Section title="People">
            <UsersTable data={data} />
          </Section>
          <Section title="Failing flights">
            <FailingTable data={data} />
          </Section>
          <Section title="Owner notices">
            <Notices data={data} />
          </Section>
          <Section title="Poll log (latest 100)">
            <PollTable data={data} />
          </Section>
          <Section title="Errors (latest 50, kept 30 days)">
            <ErrorTable data={data} />
          </Section>
        </>
      )}
    </AdminFrame>
  );
}
