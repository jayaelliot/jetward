import { describe, expect, it } from "vitest";
import { gateFilterFor, gateLayerFilter } from "../src/map/airport-layers.ts";

const found = [{ ref: "F7" }, { ref: "F9" }];

describe("gateFilterFor", () => {
  it("leaves the tile gate labels out only while the own-gate highlight is shown", () => {
    expect(gateFilterFor({ ownGate: true }, found)).toEqual(gateLayerFilter(["F7", "F9"]));
  });

  it("keeps every tile gate label when the own-gate highlight is switched off", () => {
    expect(gateFilterFor({ ownGate: false }, found)).toEqual(gateLayerFilter([]));
  });

  it("is the plain gate filter when nothing was found", () => {
    expect(gateFilterFor({ ownGate: true }, [])).toEqual(gateLayerFilter([]));
  });
});
