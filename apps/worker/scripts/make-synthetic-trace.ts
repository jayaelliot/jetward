// Writes test/fixtures/synthetic-trace-xx100.json: a SYNTHETIC adsb.lol trace of an invented
// flight (see test/fixtures/synthetic-trace.ts). Deterministic: running it twice gives the same file.
// Usage: pnpm --filter @jetward/worker fixtures:trace
import { writeFileSync } from "node:fs";
import { buildSyntheticTrace, serializeSyntheticTrace } from "../test/fixtures/synthetic-trace.ts";

const out = new URL("../test/fixtures/synthetic-trace-xx100.json", import.meta.url);
const { body, meta } = buildSyntheticTrace();
writeFileSync(out, serializeSyntheticTrace(body));
console.log(`wrote ${out.pathname}: ${(body.trace as unknown[]).length} points`);
console.log(JSON.stringify(meta));
