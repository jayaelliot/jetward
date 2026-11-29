/**
 * The adsb.lol key is optional in code but a required step in the self-hosting guide: without it
 * adsb.lol allows 500 requests per day per IP address, and Workers share addresses. Say so once
 * per Worker isolate, as one plain line in Workers Logs.
 */
export const ADSB_KEY_WARNING =
  "ADSBLOL_API_KEY is not set: adsb.lol allows 500 requests/day per IP without a key. Get a free key at https://www.adsb.lol/request and set it with `wrangler secret put ADSBLOL_API_KEY` (docs/self-hosting.md#adsblol-api-key).";

let warned = false;

export function warnIfAdsbKeyMissing(env: { ADSBLOL_API_KEY?: string | undefined }) {
  if (warned || env.ADSBLOL_API_KEY?.trim()) return;
  warned = true;
  console.warn(ADSB_KEY_WARNING);
}

/** Test hook: forget that the warning was given. */
export function resetAdsbKeyWarning() {
  warned = false;
}
