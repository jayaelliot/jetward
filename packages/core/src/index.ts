/**
 * @jetward/core: the shared flight-logic module (ADR 0002).
 * Pure TypeScript, no I/O, no clock access (time is passed in). Every threshold lives in
 * CONFIG (config.ts).
 * Add each function to `registry` so the fixture harness can drive it.
 */

export type { Overview } from "./admin.ts";
export * from "./airlines.ts";
export * from "./alerts.ts";
export { CHECK_NOW } from "./check-now.ts";
export { CONFIG, type Config } from "./config.ts";
export * from "./connection.ts";
export * from "./csv.ts";
export * from "./email.ts";
export * from "./flightNumber.ts";
export * from "./friends.ts";
export * from "./geo.ts";
export * from "./import/csv.ts";
export * from "./live.ts";
export * from "./passport.ts";
export * from "./phase.ts";
export * from "./position.ts";
export * from "./public-flight.ts";
export { REGION_COUNTRIES } from "./regions.ts";
export * from "./settings.ts";
export * from "./time.ts";
export * from "./track.ts";
export * from "./types.ts";
export * from "./view.ts";
export * from "./visa/index.ts";
