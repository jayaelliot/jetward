/**
 * Traveller-facing city names for the airport bundle. OurAirports' `municipality` is the
 * administrative place (DPS "Kuta, Badung", KUL "Sepang", NRT "Narita"), not the city people say.
 * Rules: an override wins; else drop a trailing "(…)" and anything after the first comma.
 */
export const CITY_OVERRIDES = {
  ATH: "Athens",
  BGY: "Milan",
  BRU: "Brussels",
  BVA: "Paris",
  CEB: "Cebu",
  CGN: "Cologne",
  CXR: "Nha Trang",
  DPS: "Bali",
  FRA: "Frankfurt",
  KUL: "Kuala Lumpur",
  LIN: "Milan",
  MXP: "Milan",
  NRT: "Tokyo",
  TPE: "Taipei",
  USM: "Koh Samui",
  VCE: "Venice",
};

export function cleanCity(iata, municipality) {
  const override = CITY_OVERRIDES[iata];
  if (override) return override;
  return municipality
    .replace(/\s*\(.*\)\s*$/, "")
    .split(",")[0]
    .trim();
}
