import { ago, when } from "../helpers.ts";
import { Table } from "../parts.tsx";
import type { Overview } from "../types.ts";

export function DevicesTable({ data }: { data: Overview }) {
  if (data.devices.length === 0)
    return <p class="admin-empty">No devices have turned on push yet.</p>;
  return (
    <Table>
      <thead>
        <tr>
          <th>Who</th>
          <th>Device</th>
          <th>Last seen</th>
          <th>Last push ok</th>
          <th>Push gone (410)</th>
          <th class="num">Fails</th>
          <th>Last error</th>
        </tr>
      </thead>
      <tbody>
        {data.devices.map((d) => (
          <tr key={d.id}>
            <td>{d.firstName}</td>
            <td>
              {d.label ?? "Unnamed"}
              {d.muted ? " (muted)" : ""}
            </td>
            <td>{ago(d.lastSeenAt, data.now)}</td>
            <td>{ago(d.lastOkAt, data.now)}</td>
            <td>{d.last410At ? when(d.last410At) : "-"}</td>
            <td class="num">{d.failCount}</td>
            <td class="wrap">{d.lastError ?? "-"}</td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}

export function UsersTable({ data }: { data: Overview }) {
  return (
    <Table>
      <thead>
        <tr>
          <th>Name</th>
          <th>Email</th>
          <th>Role</th>
          <th>Last seen</th>
          <th class="num">Flights</th>
        </tr>
      </thead>
      <tbody>
        {data.users.map((u) => (
          <tr key={u.id}>
            <td>{u.firstName}</td>
            <td class="wrap">{u.email ?? "-"}</td>
            <td>{u.role === "owner" ? "Owner" : "Member"}</td>
            <td>{ago(u.lastSeenAt, data.now)}</td>
            <td class="num">{u.flightCount}</td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}

export function FailingTable({ data }: { data: Overview }) {
  if (data.failing.length === 0) return <p class="admin-empty">No flights are failing.</p>;
  return (
    <Table>
      <thead>
        <tr>
          <th>Flight</th>
          <th>Status</th>
          <th class="num">Fails</th>
          <th>Last polled</th>
          <th>Next poll</th>
          <th>Last error</th>
        </tr>
      </thead>
      <tbody>
        {data.failing.map((f) => (
          <tr key={f.id}>
            <td>{f.key}</td>
            <td>{f.status}</td>
            <td class="num">{f.failCount}</td>
            <td>{ago(f.lastPolledAt, data.now)}</td>
            <td>{f.nextPollAt ? when(f.nextPollAt) : "-"}</td>
            <td class="wrap">{f.lastError ?? "-"}</td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}

export function Notices({ data }: { data: Overview }) {
  if (data.notices.length === 0) return <p class="admin-empty">Nothing needed your attention.</p>;
  return (
    <Table scroll>
      <thead>
        <tr>
          <th>When</th>
          <th>Notice</th>
          <th>Push</th>
        </tr>
      </thead>
      <tbody>
        {data.notices.map((n) => (
          <tr key={n.id}>
            <td>{when(n.at)}</td>
            <td class="wrap">{n.summary}</td>
            <td>{n.pushStatus ?? "-"}</td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}

export function PollTable({ data }: { data: Overview }) {
  if (data.polls.length === 0) return <p class="admin-empty">No polls logged yet.</p>;
  return (
    <Table scroll>
      <thead>
        <tr>
          <th>When</th>
          <th>Kind</th>
          <th>Flight</th>
          <th class="num">Units</th>
          <th class="num">HTTP</th>
          <th class="num">ms</th>
          <th>Note</th>
        </tr>
      </thead>
      <tbody>
        {data.polls.map((p) => (
          <tr key={p.id}>
            <td>{when(p.at)}</td>
            <td>{p.kind}</td>
            <td>{p.flight ?? "-"}</td>
            <td class="num">{p.units}</td>
            <td class="num">{p.httpStatus ?? "-"}</td>
            <td class="num">{p.ms ?? "-"}</td>
            <td class="wrap">{p.note ?? ""}</td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}

export function ErrorTable({ data }: { data: Overview }) {
  if (data.errors.length === 0) return <p class="admin-empty">No errors in the last 30 days.</p>;
  return (
    <Table scroll>
      <thead>
        <tr>
          <th>When</th>
          <th>Where</th>
          <th>Message</th>
        </tr>
      </thead>
      <tbody>
        {data.errors.map((e) => (
          <tr key={e.id}>
            <td>{when(e.at)}</td>
            <td>{e.source}</td>
            <td class="wrap">{e.message}</td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}
