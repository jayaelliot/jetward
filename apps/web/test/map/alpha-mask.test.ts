import { describe, expect, it } from "vitest";
import { alphaMaskFromRgba } from "../../src/map/alpha-mask.ts";

describe("alphaMaskFromRgba", () => {
  it("uses the alpha byte, defaults missing alpha to zero, and includes 128", () => {
    const rgba = new Uint8Array([0, 0, 0, 127, 0, 0, 0, 128, 0, 0, 0, 129, 0, 0, 0]);
    expect(alphaMaskFromRgba(rgba, 4)).toEqual(new Uint8Array([0, 1, 1, 0]));
  });
});
