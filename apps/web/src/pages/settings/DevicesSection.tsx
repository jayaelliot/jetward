import { useEffect, useState } from "preact/hooks";
import { api } from "../../data/api.ts";
import { agoLabel } from "../../lib/format.ts";
import { userAgentLabel } from "../../lib/platform.ts";
import { showToast } from "../../lib/toast.ts";
import { Button } from "../../ui/Button.tsx";
import { ConfirmDialog } from "../../ui/ConfirmDialog.tsx";
import { Group, TextField } from "../../ui/Field.tsx";
import { IconLaptop, IconSmartphone } from "../../ui/icons.tsx";
import { Switch } from "../../ui/Segmented.tsx";

interface Device {
  id: string;
  label: string | null;
  muted: number;
  userAgent: string | null;
  lastSeenAt: number | null;
  last410At: number | null;
  failCount: number;
  createdAt: number;
}

function deviceName(d: Device): string {
  if (d.label) return d.label;
  return userAgentLabel(d.userAgent ?? "", "device");
}

const isLaptop = (d: Device) => /Macintosh|Windows/.test(d.userAgent ?? "");

/* ---- Devices ---- */

export function DevicesSection() {
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [removing, setRemoving] = useState<Device | null>(null);
  const nowSec = Math.floor(Date.now() / 1000);

  function load() {
    api<{ devices: Device[] }>("/api/devices")
      .then((r) => {
        setDevices(r.devices);
        setFailed(false);
      })
      .catch(() => setFailed(true));
  }
  useEffect(load, []);

  async function patch(id: string, body: { label?: string; muted?: boolean }) {
    try {
      await api(`/api/devices/${id}`, { method: "PATCH", body });
      load();
    } catch {
      showToast("Couldn't change that device. Try again.");
    }
  }

  async function remove(id: string) {
    try {
      await api(`/api/devices/${id}`, { method: "DELETE" });
      setRemoving(null);
      load();
    } catch {
      showToast("Couldn't remove that device. Try again.");
    }
  }

  const has = devices != null && devices.length > 0;
  return (
    <>
      <Group
        level={2}
        title="Devices that get alerts"
        action={
          has ? (
            <Button
              variant="plain"
              small
              onClick={() => {
                setEditing((e) => !e);
                setRenaming(null);
              }}
            >
              {editing ? "Done" : "Edit"}
            </Button>
          ) : undefined
        }
      >
        {devices == null ? (
          <p class="st-note t-body t-ink2">
            {failed ? "The device list needs a connection." : "Loading…"}
          </p>
        ) : devices.length === 0 ? (
          <p class="st-note t-body t-ink2">No device is set up for alerts yet.</p>
        ) : (
          devices.map((d) => {
            const icon = isLaptop(d) ? <IconLaptop size={20} /> : <IconSmartphone size={20} />;
            const seen = d.lastSeenAt
              ? `Last seen ${agoLabel(d.lastSeenAt, nowSec)}`
              : "Not seen yet";
            const problem = d.last410At ? (
              <span class="st-line st-line--bad">
                Not receiving alerts. Open the app on that device to reconnect it.
              </span>
            ) : d.failCount > 0 ? (
              <span class="st-line st-line--warn">The last alert to this device failed.</span>
            ) : null;
            if (!editing) {
              return (
                <Switch
                  key={d.id}
                  icon={icon}
                  label={
                    <>
                      {deviceName(d)}
                      <span class="vh"> alerts</span>
                    </>
                  }
                  description={
                    <>
                      <span class="st-line">{seen}</span>
                      {problem}
                    </>
                  }
                  checked={!d.muted}
                  onChange={(on) => void patch(d.id, { muted: !on })}
                />
              );
            }
            return (
              <div key={d.id} class="ui-row ui-row--icon st-edit">
                <span class="ui-row__icon">{icon}</span>
                {renaming === d.id ? (
                  <form
                    class="st-edit__form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void patch(d.id, { label: name.trim() || deviceName(d) });
                      setRenaming(null);
                    }}
                  >
                    <TextField
                      label="Device name"
                      labelHidden
                      value={name}
                      maxLength={40}
                      autofocus
                      onValue={setName}
                    />
                    <span class="st-edit__actions">
                      <Button small type="submit">
                        Save
                      </Button>
                      <Button variant="plain" small onClick={() => setRenaming(null)}>
                        Cancel
                      </Button>
                    </span>
                  </form>
                ) : (
                  <>
                    <span class="st-edit__text">
                      <span class="t-body">{deviceName(d)}</span>
                      <span class="t-foot t-ink2">{seen}</span>
                    </span>
                    <span class="st-edit__actions">
                      <Button
                        variant="plain"
                        small
                        onClick={() => {
                          setName(d.label ?? deviceName(d));
                          setRenaming(d.id);
                        }}
                      >
                        Rename
                      </Button>
                      <Button variant="destructive" small onClick={() => setRemoving(d)}>
                        Remove
                      </Button>
                    </span>
                  </>
                )}
              </div>
            );
          })
        )}
      </Group>
      <ConfirmDialog
        open={removing != null}
        title={removing ? `Remove ${deviceName(removing)}?` : "Remove this device?"}
        message="It stops getting alerts. Open the app on it later to set it up again."
        cancelLabel="Keep"
        confirmLabel="Remove"
        onCancel={() => setRemoving(null)}
        onConfirm={() => removing && void remove(removing.id)}
      />
    </>
  );
}
