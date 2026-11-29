export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  ENVIRONMENT: string;
  /** Public origin of the app, e.g. "https://flights.example.com" (WebAuthn RP, links, VAPID sub). */
  APP_ORIGIN: string;
  /** Public VAPID key (config, ADR 0013). */
  VAPID_PUBLIC_KEY: string;
  /**
   * "on" offers the Satellite map style (EOX Sentinel-2 cloudless imagery, CC BY-NC-SA 4.0: personal,
   * non-commercial use only). Anything else, or unset, keeps it off (see satelliteImageryOn).
   */
  SATELLITE_IMAGERY?: string;
  /** Secrets (wrangler secret put). Unset locally until .dev.vars has them. */
  VAPID_PRIVATE_KEY?: string;
  RAPIDAPI_KEY?: string;
  /**
   * OpenSky API client (OAuth2 client credentials) for the after-landing flown path. Off by
   * default: both unset = the OpenSky step is skipped silently and the path is our own adsb.lol
   * samples. OpenSky's API is offered for research and non-commercial use only: check their terms
   * (https://opensky-network.org/about/terms-of-use) before you turn it on.
   */
  OPENSKY_CLIENT_ID?: string;
  OPENSKY_CLIENT_SECRET?: string;
  /**
   * Free adsb.lol API key (https://www.adsb.lol/request), sent as `x-api-key` on every adsb.lol
   * request. Strongly recommended: without it adsb.lol allows 500 requests per day per IP address
   * (1,000 with a key) and Workers share addresses. Unset = unkeyed requests, with a one-line
   * warning in the Worker logs (lib/adsb-key.ts).
   */
  ADSBLOL_API_KEY?: string;
  /**
   * Key for share-link tokens: token = base64url(HMAC-SHA256(key, link id)). Unset = share
   * links are off (the API answers 503, /s/... shows the ended page).
   */
  SHARE_LINK_SECRET?: string;
}
