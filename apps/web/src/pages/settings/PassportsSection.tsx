import { MAX_PASSPORTS } from "@jetward/core";
import { useId, useState } from "preact/hooks";
import { type PassportsUpdate, usePassports } from "../../data/passports.ts";
import { showToast } from "../../lib/toast.ts";
import { Button } from "../../ui/Button.tsx";
import { Group, Row } from "../../ui/Field.tsx";
import { IconPlus } from "../../ui/icons.tsx";
import { AddPassportSheet } from "../where/AddPassportSheet.tsx";
import { countryName } from "../where/country-names.ts";

/* ---- Passports ---- */

/**
 * The passports I hold, up to three. Only the country is saved, never shared.
 * Changing them needs a connection; the list itself shows offline from the on-device copy.
 */
export function PassportsSection() {
  const { passports, ready, set, online } = usePassports();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const footId = useId();
  const full = passports.length >= MAX_PASSPORTS;
  const blocked = !online;

  async function save(next: PassportsUpdate): Promise<boolean> {
    const res = await set(next);
    if (res === "ok") return true;
    showToast(
      res === "offline"
        ? "Changing passports needs a connection."
        : "Couldn't save that. Try again.",
    );
    return false;
  }

  /** Puts a removed passport back where it was, on the list as it is when this runs. */
  async function restore(code: string, index: number) {
    await save((now) => {
      const current = now.filter((c) => c !== code);
      const at = Math.min(index, current.length);
      return [...current.slice(0, at), code, ...current.slice(at)];
    });
  }

  async function remove(code: string) {
    const index = passports.indexOf(code);
    setRemoving(code);
    const saved = await save((now) => now.filter((c) => c !== code));
    setRemoving((r) => (r === code ? null : r));
    if (!saved) return;
    showToast(`Removed ${countryName(code)}.`, {
      label: "Undo",
      run: () => void restore(code, index),
    });
  }

  return (
    <>
      <Group
        level={2}
        title="Your passports"
        footer={
          <span id={footId}>
            Only the country is saved. Never shared with friends.
            {full ? " You can add up to 3. Remove one to add another." : ""}
            {blocked ? " Changing passports needs a connection." : ""}
          </span>
        }
      >
        {ready && passports.length === 0 ? (
          <p class="st-note t-body t-ink2">No passport added yet.</p>
        ) : null}
        {passports.map((code) => (
          <div key={code} class="ui-row st-edit">
            <span class="st-edit__text">
              <span class="t-body">{countryName(code)}</span>
            </span>
            <Button
              variant="destructive"
              small
              loading={removing === code ? "Saving…" : false}
              disabled={blocked ? "focusable" : false}
              aria-describedby={blocked ? footId : undefined}
              aria-label={`Remove ${countryName(code)} passport`}
              onClick={() => void remove(code)}
            >
              Remove
            </Button>
          </div>
        ))}
        <Row
          icon={<IconPlus size={20} />}
          label="Add a passport"
          class="st-action"
          chevron={false}
          value={
            passports.length > 0 ? (
              <span class="tnum">
                {passports.length} of {MAX_PASSPORTS}
              </span>
            ) : undefined
          }
          disabled={full || blocked}
          describedBy={full || blocked ? footId : undefined}
          onClick={() => setAdding(true)}
        />
      </Group>
      <AddPassportSheet open={adding} onClose={() => setAdding(false)} />
    </>
  );
}
