import {
  type EntryGroup,
  type EntryKind,
  type EntryResult,
  ETA_TABLE,
  groupEntries,
} from "@jetward/core";
import type { ComponentChildren } from "preact";
import { useMemo, useState } from "preact/hooks";
import { countryName, matchesCountry, sortCountries } from "../../ref/country-names.ts";
import { Group, TextField } from "../../ui/Field.tsx";
import { IconChevronRight, IconExternalLink } from "../../ui/icons.tsx";
import type { EntryFilter } from "./entry-map.ts";
import "./Where.css";

export interface EntryListProps {
  /** `entryMap` output: the best result for every destination. */
  map: Readonly<Record<string, EntryResult>>;
  /** "via DE" per destination, null where the passports agree. */
  via: Readonly<Record<string, string | null>>;
  filter: EntryFilter;
  /** The chip row (shared with the Map), placed under the search field. */
  chips: ComponentChildren;
  onPick: (code: string) => void;
}

/** The official page of a named eTA group, from the table. */
function etaUrl(name: string | undefined): string | null {
  if (!name) return null;
  return Object.values(ETA_TABLE).find((e) => e.name === name && e.live)?.officialUrl ?? null;
}

interface Shown {
  group: EntryGroup;
  codes: string[];
}

/**
 * The list view: search, the chips, then the groups in rank order. Every destination in
 * the matrix is here, including the ones too small for the map. Tapping a row opens its card.
 */
export function EntryList({ map, via, filter, chips, onPick }: EntryListProps) {
  const [query, setQuery] = useState("");
  const groups = useMemo(() => groupEntries(map), [map]);
  const shown = useMemo<Shown[]>(() => {
    const out: Shown[] = [];
    for (const group of groups) {
      if (filter !== "all" && group.kind !== (filter as EntryKind)) continue;
      const codes = sortCountries(group.codes.filter((c) => matchesCountry(c, query)));
      if (codes.length > 0) out.push({ group, codes });
    }
    return out;
  }, [groups, filter, query]);
  const total = shown.reduce((n, g) => n + g.codes.length, 0);
  const asked = query.trim() !== "";

  return (
    <div class="wg-list">
      <TextField
        label="Search countries"
        labelHidden
        placeholder="Search countries"
        value={query}
        onValue={setQuery}
        autocomplete="off"
        autocapitalize="off"
        autoCorrect="off"
        spellcheck={false}
        enterkeyhint="search"
        inputMode="search"
      />
      <p class="vh" role="status">
        {asked ? `${total} ${total === 1 ? "country" : "countries"} found` : ""}
      </p>
      {chips}
      {total === 0 ? (
        <p class="wg-list__none t-subhead t-ink2">
          {asked
            ? `No country matches “${query.trim()}”. Try another spelling.`
            : "Nothing in this group."}
        </p>
      ) : (
        shown.map(({ group, codes }) => {
          const url = etaUrl(group.eta);
          return (
            <Group
              key={group.key}
              level={2}
              title={`${group.head} · ${codes.length}`}
              action={
                url ? (
                  <a
                    class="ui-btn ui-btn--plain ui-btn--small"
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Official site <IconExternalLink size={12} />
                    <span class="vh"> (opens in a new tab)</span>
                  </a>
                ) : undefined
              }
            >
              {codes.map((code) => (
                <CountryRow
                  key={code}
                  code={code}
                  kind={group.kind}
                  via={via[code] ?? null}
                  onPick={onPick}
                />
              ))}
            </Group>
          );
        })
      )}
    </div>
  );
}

function CountryRow({
  code,
  kind,
  via,
  onPick,
}: {
  code: string;
  kind: EntryKind;
  via: string | null;
  onPick: (code: string) => void;
}) {
  return (
    <button type="button" class="ui-row wg-row" onClick={() => onPick(code)}>
      <span class={`wg-sw wg-sw--${kind}`} aria-hidden="true" />
      <span class="ui-row__label t-body">{countryName(code)}</span>
      {via ? <span class="ui-row__value">via {via}</span> : null}
      <IconChevronRight size={14} stroke={2.4} class="ui-row__chev" />
    </button>
  );
}
