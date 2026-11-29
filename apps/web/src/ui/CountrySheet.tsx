import {
  type EntryResult,
  ETA_CHECKED_AT,
  entriesByPassport,
  entryFor,
  entryHead,
  entryKind,
  entryLine,
  entrySub,
  sameEntry,
  usablePassports,
  type VisaMatrix,
} from "@jetward/core";
import { useRef } from "preact/hooks";
import { countryName } from "../ref/country-names.ts";
import { Button } from "./Button.tsx";
import { Disclaimer } from "./Disclaimer.tsx";
import { Group, Row } from "./Field.tsx";
import { IconCheck } from "./icons.tsx";
import { ModalSheet } from "./ModalSheet.tsx";
import "../pages/where/Where.css"; // the sheet's styles live with the Where page's (one sheet, order kept)

export interface CountrySheetProps {
  open: boolean;
  /** ISO2 of the country; kept while the sheet slides away. */
  code: string | null;
  passports: readonly string[];
  matrix: VisaMatrix;
  onClose: () => void;
  /** Opened from a flight that connects here: adds the transit note. */
  connecting?: boolean;
  /** From the flight page only: "See all countries". */
  onSeeAll?: () => void;
}

/** "11 Nov 2026" from the table's check date. */
function checkedOn(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

const words = (r: EntryResult) => entryLine(r) ?? "No data";

/**
 * A country's entry card: the answer in words with its swatch, which passport gives
 * what, the named eTA with its official link, and the notes. Shared by the map, the list and the
 * flight page.
 */
export function CountrySheet({
  open,
  code,
  passports,
  matrix,
  onClose,
  connecting = false,
  onSeeAll,
}: CountrySheetProps) {
  // Keep the last country on screen while the sheet slides out.
  const last = useRef<string | null>(code);
  if (code) last.current = code;
  const shown = code ?? last.current;
  const mine = usablePassports(passports, matrix);
  if (!shown || mine.length === 0) {
    return (
      <ModalSheet open={false} title="Country" onClose={onClose} size="fit">
        <div />
      </ModalSheet>
    );
  }
  const best = entryFor(mine, shown, matrix);
  const each = entriesByPassport(mine, shown, matrix);
  const kind = entryKind(best);
  const differ = !each.every((e) => sameEntry(e.result, best));
  const eta = kind === "eta" ? best.eta : undefined;
  const name = countryName(shown);

  return (
    <ModalSheet
      open={open}
      title={name}
      onClose={onClose}
      size="fit"
      cancelLabel={null}
      action={
        <Button variant="plain" onClick={onClose}>
          Done
        </Button>
      }
    >
      <div class="wg-card">
        <div class="wg-card__head">
          <span class="wg-card__line">
            <span class={`wg-sw wg-sw--lg wg-sw--${kind}`} aria-hidden="true" />
            <span class="wg-card__title t-title2">{entryHead(best)}</span>
          </span>
          <p class="t-subhead t-ink2">{entrySub(best, countryName(best.viaPassport))}</p>
        </div>

        {mine.length === 1 ? (
          <Group>
            <Row label="Passport" value={countryName(mine[0] as string)} />
          </Group>
        ) : (
          <Group title="By passport" footer={differ ? undefined : "Same with all your passports."}>
            {each.map((e) => (
              <Row
                key={e.passport}
                label={countryName(e.passport)}
                value={
                  <span class="wg-best">
                    {words(e.result)}
                    {differ && e.passport === best.viaPassport ? (
                      <>
                        <IconCheck size={16} stroke={2.4} class="wg-best__tick" />
                        <span class="vh"> (best)</span>
                      </>
                    ) : null}
                  </span>
                }
              />
            ))}
          </Group>
        )}

        {eta ? (
          <Group
            footer={eta.feeText ? `Fee checked ${checkedOn(ETA_CHECKED_AT)}.` : undefined}
            class="wg-card__eta"
          >
            <Row label="Authorisation" value={eta.name} />
            {eta.feeText ? <Row label="Fee" value={eta.feeText} /> : null}
            <Row label="Official site" href={eta.officialUrl} external />
          </Group>
        ) : null}

        <div class="wg-card__notes">
          {connecting ? (
            <p class="t-subhead t-ink2">You connect here. Transit rules are not covered.</p>
          ) : (
            <p class="t-foot">Transit rules not covered.</p>
          )}
          <Disclaimer dataDate={matrix.dataDate} override={best.override} />
        </div>

        {onSeeAll ? (
          <Button variant="plain" onClick={onSeeAll}>
            See all countries
          </Button>
        ) : null}
      </div>
    </ModalSheet>
  );
}
