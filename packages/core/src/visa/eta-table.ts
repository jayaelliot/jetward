/**
 * Hand-kept table of electronic travel authorisations. Keyed by destination
 * ISO2. Only facts confirmed against official sources are filled in; everything not confirmed is null. Re-check before each release and bump `ETA_CHECKED_AT`.
 */

export type EtaName = "ETIAS" | "UK ETA" | "ESTA" | "Canada eTA" | "Australia ETA";

export interface EtaInfo {
  name: EtaName;
  /** Fee as the official page states it, or null when not verified. */
  feeText: string | null;
  officialUrl: string;
  /**
   * False while the scheme is not in operation. The lookup must not show a scheme that is not
   * live: flip this to true for ETIAS once the Commission announces a start date.
   */
  live: boolean;
}

/**
 * When the fees below were read from their official pages (UK gov.uk 2026-11-08, Canada canada.ca
 * 2026-11-08). The ETIAS "not in operation" status was re-checked on 2026-11-11 (see ETIAS below).
 */
export const ETA_CHECKED_AT = "2026-11-08";

/** UK: "An ETA costs £20" (gov.uk, fetched 2026-11-08). */
const UK_ETA: EtaInfo = {
  name: "UK ETA",
  feeText: "GBP 20",
  officialUrl: "https://www.gov.uk/guidance/apply-for-an-electronic-travel-authorisation-eta",
  live: true,
};

/** Canada: "It only costs CAN$7" (canada.ca, page dated 2026-06-05). */
const CANADA_ETA: EtaInfo = {
  name: "Canada eTA",
  feeText: "CAD 7",
  officialUrl:
    "https://www.canada.ca/en/immigration-refugees-citizenship/services/visit-canada/eta.html",
  live: true,
};

/** US ESTA: fee not verified on a primary page (research note #13). */
const US_ESTA: EtaInfo = {
  name: "ESTA",
  feeText: null,
  officialUrl: "https://esta.cbp.gov",
  live: true,
};

/** Australia ETA: official page returned 403, fee not verified (research note #15). */
const AU_ETA: EtaInfo = {
  name: "Australia ETA",
  feeText: null,
  officialUrl: "https://immi.homeaffairs.gov.au",
  live: true,
};

/**
 * ETIAS: fee EUR 20 once operational, but the official page (6 Oct 2025) says "currently not in
 * operation" and gives no start date. Not live as of 2026-11-11.
 */
const ETIAS: EtaInfo = {
  name: "ETIAS",
  feeText: "EUR 20",
  officialUrl:
    "https://home-affairs.ec.europa.eu/policies/schengen/smart-borders/european-travel-information-authorisation-system_en",
  live: false,
};

/**
 * Schengen Area members in 2026 (29 states; Bulgaria and Romania joined fully on 2025-01-01).
 * Source: https://home-affairs.ec.europa.eu/policies/schengen/schengen-area_en
 * (the page fetch did not show the member list as text; list from the Commission's published
 * membership, re-check at each release). Ireland and Cyprus are EU but not Schengen.
 */
export const SCHENGEN_MEMBERS: readonly string[] = [
  "AT",
  "BE",
  "BG",
  "CH",
  "CZ",
  "DE",
  "DK",
  "EE",
  "ES",
  "FI",
  "FR",
  "GR",
  "HR",
  "HU",
  "IS",
  "IT",
  "LI",
  "LT",
  "LU",
  "LV",
  "MT",
  "NL",
  "NO",
  "PL",
  "PT",
  "RO",
  "SE",
  "SI",
  "SK",
];

export type EtaTable = Readonly<Record<string, EtaInfo>>;

export const ETA_TABLE: EtaTable = {
  GB: UK_ETA,
  CA: CANADA_ETA,
  US: US_ESTA,
  AU: AU_ETA,
  ...Object.fromEntries(SCHENGEN_MEMBERS.map((code) => [code, ETIAS])),
};
