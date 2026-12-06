/**
 * Passport stamp regions: four buckets that pick the stamp shape.
 *   EU   Europe (circle)
 *   AP   Asia-Pacific incl. Oceania (rounded square)
 *   AM   Americas (octagon)
 *   AFME Africa and Middle East (hexagon)
 *
 * Source: our own grouping, started from the UN M49 geoscheme (continental regions and
 * sub-regions, https://unstats.un.org/unsd/methodology/m49/) with these judgement calls:
 *   - Turkey, Russia, Cyprus, Armenia, Azerbaijan and Georgia go to EU (Council of Europe states;
 *     UN M49 files the last four under Western Asia).
 *   - The Middle East (UN "Western Asia" minus the above) goes to AFME with Africa.
 *   - Central Asia, South Asia and the Pacific go to AP. The US Minor Outlying Islands (UM: Wake,
 *     Midway) go to AP because they lie in the Pacific; Greenland (GL) goes to AM.
 *   - Kosovo (XK, an unofficial code the airport data uses) goes to EU.
 *   - Antarctica (AQ) and unknown codes have no bucket (null).
 * Codes are ISO 3166-1 alpha-2, matching the country column of apps/web/public/ref/airports.json.
 */
export type PassportRegion = "EU" | "AP" | "AM" | "AFME";

const GROUPS: Record<PassportRegion, string> = {
  EU: "AD AL AM AT AX AZ BA BE BG BY CH CY CZ DE DK EE ES FI FO FR GB GE GG GI GR HR HU IE IM IS IT JE LI LT LU LV MC MD ME MK MT NL NO PL PT RO RS RU SE SI SJ SK SM TR UA VA XK",
  AP: "AF AS AU BD BN BT CC CK CN CX FJ FM GU HK ID IN IO JP KG KH KI KP KR KZ LA LK MH MM MN MO MP MV MY NC NF NP NR NU NZ PF PG PH PK PN PW SB SG TH TJ TK TL TM TO TV TW UM UZ VN VU WF WS",
  AM: "AG AI AR AW BB BL BM BO BQ BR BS BZ CA CL CO CR CU CW DM DO EC FK GD GF GL GP GS GT GY HN HT JM KN KY LC MF MQ MS MX NI PA PE PM PR PY SR SV SX TC TT US UY VC VE VG VI",
  AFME: "AE AO BF BH BI BJ BW CD CF CG CI CM CV DJ DZ EG EH ER ET GA GH GM GN GQ GW IL IQ IR JO KE KM KW LB LR LS LY MA MG ML MR MU MW MZ NA NE NG OM PS QA RE RW SA SC SD SH SL SN SO SS ST SY SZ TD TG TN TZ UG YE YT ZA ZM ZW",
};

const byCountry = new Map<string, PassportRegion>();
for (const region of Object.keys(GROUPS) as PassportRegion[]) {
  for (const code of GROUPS[region].split(" ")) {
    if (byCountry.has(code)) throw new Error(`Country ${code} is in two passport regions`);
    byCountry.set(code, region);
  }
}

/** Stamp region for an ISO 3166-1 alpha-2 country code, or null when unmapped. */
export function regionOfCountry(country: string): PassportRegion | null {
  return byCountry.get(country.trim().toUpperCase()) ?? null;
}

/** Every country code that has a region (for tests and tooling). */
export const REGION_COUNTRIES: readonly string[] = [...byCountry.keys()];
