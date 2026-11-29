import type { fetchAdsb } from "./adsb/adsblol.ts";
import type { Env } from "./env.ts";
import { createAeroDataBox } from "./provider/aerodatabox.ts";
import type { FlightProvider } from "./provider/types.ts";
import { userAgent } from "./provider/user-agent.ts";
import type { fetchTrace } from "./track/trace.ts";

/** External services, swappable in tests (no live units or ADS-B calls in tests). */
let providerOverride: FlightProvider | null | undefined;
let adsbOverride: typeof fetchAdsb | undefined;
let traceOverride: typeof fetchTrace | undefined;
let beforeImportCommitOverride: (() => Promise<void>) | undefined;

export function getProvider(env: Env): FlightProvider | null {
  if (providerOverride !== undefined) return providerOverride;
  if (!env.RAPIDAPI_KEY) return null;
  return createAeroDataBox({ apiKey: env.RAPIDAPI_KEY, userAgent: userAgent(env) });
}

export const getAdsb = () => adsbOverride;
export const getTrace = () => traceOverride;

/** Test-only synchronization point; unset in normal Worker operation. */
export async function beforeImportCommit(): Promise<void> {
  await beforeImportCommitOverride?.();
}

export function setTestDeps(d: {
  provider?: FlightProvider | null;
  adsb?: typeof fetchAdsb;
  trace?: typeof fetchTrace;
  beforeImportCommit?: () => Promise<void>;
}) {
  providerOverride = d.provider;
  adsbOverride = d.adsb;
  traceOverride = d.trace;
  beforeImportCommitOverride = d.beforeImportCommit;
}
