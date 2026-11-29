import { useEffect, useLayoutEffect, useState } from "preact/hooks";
import { usePassports } from "../../data/passports.ts";
import { showToast } from "../../lib/toast.ts";
import { countryName, searchCountries } from "../../ref/country-names.ts";
import { useEntryData } from "../../ref/entry-data.ts";
import { Banner } from "../../ui/Banner.tsx";
import { Group, TextField } from "../../ui/Field.tsx";
import { IconCheck, IconCloudOff } from "../../ui/icons.tsx";
import { ModalSheet } from "../../ui/ModalSheet.tsx";
import "./Where.css";

export interface AddPassportSheetProps {
  open: boolean;
  onClose: () => void;
}

const UNMOUNT_AFTER_EXIT_MS = 300;

/**
 * Pick the country that issued a passport. Shared by Settings and the
 * Where screen's empty state. Saves on the tap: on success the sheet closes and a toast says so;
 * on failure it stays open with a banner. Search works offline; saving does not.
 */
export function AddPassportSheet({ open, onClose }: AddPassportSheetProps) {
  const [mounted, setMounted] = useState(open);

  useLayoutEffect(() => {
    if (open) {
      setMounted(true);
      return;
    }
    if (!mounted) return;
    // Let ModalSheet's 280 ms exit timer finish restoring focus before unmounting it.
    const timer = setTimeout(() => setMounted(false), UNMOUNT_AFTER_EXIT_MS);
    return () => clearTimeout(timer);
  }, [open, mounted]);

  if (!mounted) return null;
  return <AddPassportSheetContent open={open} onClose={onClose} />;
}

function AddPassportSheetContent({ open, onClose }: AddPassportSheetProps) {
  const { passports, set, online } = usePassports();
  const data = useEntryData();
  const [query, setQuery] = useState("");
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (open) {
      setQuery("");
      setFailed(false);
      setSaving(false);
    }
  }, [open]);

  const codes = data.matrix?.countries ?? [];
  const results = searchCountries(codes, query);
  const asked = query.trim() !== "";
  const locked = !online || saving;

  async function pick(code: string) {
    if (locked || passports.includes(code)) return;
    setSaving(true);
    setFailed(false);
    const res = await set((now) => [...now, code]);
    setSaving(false);
    if (res === "ok") {
      showToast(`Added ${countryName(code)}.`);
      onClose();
    } else {
      setFailed(true);
    }
  }

  return (
    <ModalSheet open={open} title="Add a passport" onClose={onClose} size="large">
      <div class="wg-add">
        {!online ? (
          <Banner
            tone="neutral"
            icon={<IconCloudOff />}
            title="Adding a passport needs a connection."
          />
        ) : null}
        {failed ? <Banner tone="bad" role="alert" title="Couldn't save that. Try again." /> : null}
        {data.status === "absent" ? (
          <Banner
            tone="neutral"
            icon={<IconCloudOff />}
            title="The country list isn't installed on this server"
          >
            It comes with the entry rules. The person who runs this server can add them with{" "}
            <code>pnpm ref:visa</code>.
          </Banner>
        ) : null}
        {data.status === "error" ? (
          <Banner
            tone="neutral"
            icon={<IconCloudOff />}
            title="The country list isn't on this device yet"
            action={{ label: "Try again", onClick: data.retry }}
          >
            Open the app once with a connection, then try again.
          </Banner>
        ) : null}
        <TextField
          label="Search countries"
          labelHidden
          placeholder="Country name"
          hint="Pick the country that issued the passport. Only the country is saved."
          value={query}
          onValue={setQuery}
          autocomplete="off"
          autocapitalize="off"
          autoCorrect="off"
          spellcheck={false}
          enterkeyhint="search"
          data-autofocus=""
        />
        <p class="vh" role="status">
          {asked && data.matrix
            ? `${results.length} ${results.length === 1 ? "country" : "countries"} found`
            : ""}
        </p>
        {results.length > 0 ? (
          <Group>
            {results.map((code) => {
              const added = passports.includes(code);
              return (
                <button
                  key={code}
                  type="button"
                  class="ui-row"
                  aria-disabled={added || locked ? "true" : undefined}
                  onClick={() => void pick(code)}
                >
                  <span class="ui-row__label t-body">{countryName(code)}</span>
                  {added ? (
                    <>
                      <span class="ui-row__value">Added</span>
                      <IconCheck size={18} stroke={2.4} class="wg-add__check" />
                    </>
                  ) : null}
                </button>
              );
            })}
          </Group>
        ) : data.matrix && asked ? (
          <p class="ui-field__hint">No country matches that. Try another spelling.</p>
        ) : null}
      </div>
    </ModalSheet>
  );
}
