import { describe, expect, it } from "vitest";
import {
  type MapPalette,
  QUIET_LINE_OPACITY,
  quietOps,
  recolourBasemap,
  type StyleLayerLike,
  type StyleLike,
} from "../src/map/basemap-style.ts";
import { offlinePaletteFrom, offlineStyle } from "../src/map/offline-style.ts";
import fixture from "./fixtures/positron-trimmed.json";

const P: MapPalette = {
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

const online = recolourBasemap(fixture as unknown as StyleLike, P).layers;
const offline = offlineStyle("land.json", offlinePaletteFrom(P))
  .layers as unknown as StyleLayerLike[];
const ours = { id: "lf-pp-label", type: "symbol", layout: {} } as StyleLayerLike;

describe("the quiet basemap of the Passport map", () => {
  it("hides every visible basemap symbol layer and softens the boundary lines to 45 %", () => {
    const { ops, hidden } = quietOps([...online, ours], true, []);
    const symbols = online.filter((l) => l.type === "symbol" && l.layout?.visibility !== "none");
    expect(symbols.length).toBeGreaterThan(0);
    expect([...hidden].sort()).toEqual(symbols.map((l) => l.id).sort());
    for (const l of symbols) {
      expect(ops).toContainEqual({ id: l.id, layout: "visibility", value: "none" });
    }
    const lines = ops.filter((o) => "paint" in o);
    expect(lines.map((o) => o.id).sort()).toEqual(["boundary_2", "boundary_disputed"]);
    expect(QUIET_LINE_OPACITY).toBe(0.45);
    expect(lines.every((o) => o.value === 0.45)).toBe(true);
  });

  it("never touches our own layers or layers the style keeps hidden", () => {
    const { ops } = quietOps([...online, ours], true, []);
    expect(ops.some((o) => o.id === "lf-pp-label")).toBe(false);
    const stillHidden = online.filter((l) => l.layout?.visibility === "none");
    expect(stillHidden.length).toBeGreaterThan(0);
    for (const l of stillHidden) expect(ops.some((o) => o.id === l.id)).toBe(false);
  });

  it("gives back exactly what it hid, and no more", () => {
    const quiet = quietOps(online, true, []);
    const back = quietOps(online, false, quiet.hidden);
    expect(back.hidden).toEqual([]);
    const shown = back.ops.filter((o) => "layout" in o);
    expect(shown.map((o) => o.id).sort()).toEqual([...quiet.hidden].sort());
    expect(shown.every((o) => o.value === "visible")).toBe(true);
    const lines = back.ops.filter((o) => "paint" in o);
    expect(lines.length).toBe(2);
    expect(lines.every((o) => o.value === 1)).toBe(true);
  });

  it("is safe to apply again (a theme change): the hidden list keeps what it hid", () => {
    const first = quietOps(online, true, []);
    // On the map the hidden layers now read visibility none, so a second pass finds nothing new.
    const asHidden = online.map((l) =>
      first.hidden.includes(l.id) ? { ...l, layout: { ...l.layout, visibility: "none" } } : l,
    );
    const second = quietOps(asHidden, true, first.hidden);
    expect([...second.hidden].sort()).toEqual([...first.hidden].sort());
    expect(second.ops.every((o) => "paint" in o)).toBe(true);
  });

  it("does the same on the outline map: no labels to hide, its coast at 45 %", () => {
    const { ops, hidden } = quietOps(offline, true, []);
    expect(hidden).toEqual([]);
    expect(ops).toEqual([{ id: "coast", paint: "line-opacity", value: 0.45 }]);
    expect(quietOps(offline, false, []).ops).toEqual([
      { id: "coast", paint: "line-opacity", value: 1 },
    ]);
  });
});
