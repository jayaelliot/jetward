import type { Env } from "../env.ts";

export const userAgent = (env: Env) =>
  `Jetward/1.0 (+${env.APP_ORIGIN}; self-hosted flight tracker)`;
