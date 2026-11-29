import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { recolourBasemap, type StyleLike } from "../../src/map/basemap-style.ts";
import trimmed from "../fixtures/positron-trimmed.json";

/* Our own copy of the OpenFreeMap Positron style (public/map/positron-style.json): it must carry
 * its licence notice, use only OpenFreeMap tiles, and still have every layer the app recolours. */
const copy = JSON.parse(readFileSync("public/map/positron-style.json", "utf8")) as StyleLike & {
  metadata?: Record<string, string>;
  sources: Record<string, { url?: string; tiles?: string[] }>;
};

describe("the vendored Positron style", () => {
  it("carries its licence notice and points at the notice file", () => {
    const licence = copy.metadata?.["jetward:licence"] ?? "";
    expect(licence).toContain("BSD 3-Clause");
    expect(licence).toContain("CC BY 4.0");
    expect(licence).toContain("CC BY 3.0");
    expect(licence).toContain("POSITRON-LICENSE.md");
    const notice = readFileSync("public/map/POSITRON-LICENSE.md", "utf8");
    expect(notice).toContain("BSD 3-Clause License");
    expect(notice).toContain("CC-BY 4.0");
  });

  it("takes only tiles from OpenFreeMap", () => {
    const urls = Object.values(copy.sources)
      .flatMap((s) => [s.url, ...(s.tiles ?? [])])
      .filter((u): u is string => !!u);
    expect(urls.length).toBeGreaterThan(0);
    for (const u of urls) expect(u.startsWith("https://tiles.openfreemap.org/")).toBe(true);
  });

  it("has every layer of the trimmed fixture, and recolours without losing any", () => {
    const ids = copy.layers.map((l) => l.id);
    for (const l of (trimmed as unknown as StyleLike).layers) expect(ids).toContain(l.id);
    const palette = {
      sea: "#e2e6eb",
      land: "#fafafa",
      line: "#cbd0d6",
      grid: "rgba(28, 28, 30, 0.060)",
      label: "#636366",
      labelStrong: "#1c1c1e",
      halo: "#fafafa",
      route: "#007aff",
      routeTodo: "#76767a",
      aptFill: "#ffffff",
      aptRing: "#1c1c1e",
    };
    const out = recolourBasemap(copy, palette);
    expect(out.layers.length).toBeGreaterThanOrEqual(copy.layers.length);
    expect(out.glyphs).toBeUndefined();
    expect(out.sprite).toBeUndefined();
  });
});
