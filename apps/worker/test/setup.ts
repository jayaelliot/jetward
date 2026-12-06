import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { vi } from "vitest";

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

// The suite's fixtures sit on 2026-12-03 (see T0 in fakes.ts). Pin the clock the app reads (Date only; timers
// stay real) two days before them, so the flights stay "in the future" however old the suite gets.
vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-01T00:00:00Z") });
