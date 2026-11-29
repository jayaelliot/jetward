import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";

await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);

// No network in tests: the trace host is only ever reached through an injected fetch.
const realFetch = globalThis.fetch;
globalThis.fetch = ((input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (url.startsWith("https://api.adsb.lol/")) {
    return Promise.reject(new Error(`network call in a test: ${url}`));
  }
  return realFetch(input, init);
}) as typeof fetch;
