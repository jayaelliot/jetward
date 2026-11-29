import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { registry } from "../src/registry.ts";

/**
 * Fixture-driven harness. Every file in test/fixtures/*.json is one fixture:
 *   { "fn": "<registry key>", "name": "<what it shows>", "input": <arg>, "expected": <result> }
 * or an array of such objects. Fixtures hold DERIVED data only (times, phases),
 * never raw provider payloads (retention rule).
 */
interface Fixture {
  fn: string;
  name: string;
  input: unknown;
  expected: unknown;
}

const dir = join(import.meta.dirname, "fixtures");
const files = readdirSync(dir).filter((f) => f.endsWith(".json"));

describe("core fixtures", () => {
  it("has at least one fixture file", () => {
    expect(files.length).toBeGreaterThan(0);
  });

  for (const file of files) {
    const parsed = JSON.parse(readFileSync(join(dir, file), "utf8")) as Fixture | Fixture[];
    const fixtures = Array.isArray(parsed) ? parsed : [parsed];
    describe(file, () => {
      for (const fx of fixtures) {
        it(`${fx.fn}: ${fx.name}`, () => {
          const fn = (registry as Record<string, (input: unknown) => unknown>)[fx.fn];
          expect(fn, `unknown fn "${fx.fn}" in ${file}`).toBeTypeOf("function");
          expect(fn?.(fx.input)).toEqual(fx.expected);
        });
      }
    });
  }
});
