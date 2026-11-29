import { describe, expect, it } from "vitest";
import {
  FOLLOW_EASE_MS,
  FOLLOW_MIN_GAP_MS,
  followAfterGesture,
  followCentre,
} from "../src/map/follow.ts";
import { getStage, setFollow, setInboundFocus, setScene } from "../src/map/stage.ts";

describe("follow the plane", () => {
  const plane = [4.9, 52.4];

  it("eases to the plane at most once a second", () => {
    expect(followCentre(true, plane, 0, 5_000)).toEqual([4.9, 52.4]);
    expect(followCentre(true, plane, 4_500, 5_000)).toBeNull();
    expect(followCentre(true, plane, 4_000, 5_000)).toEqual([4.9, 52.4]);
    expect(FOLLOW_MIN_GAP_MS).toBe(1000);
    expect(FOLLOW_EASE_MS).toBeLessThan(FOLLOW_MIN_GAP_MS);
  });

  it("does nothing when off or when there is no plane", () => {
    expect(followCentre(false, plane, 0, 5_000)).toBeNull();
    expect(followCentre(true, null, 0, 5_000)).toBeNull();
    expect(followCentre(true, undefined, 0, 5_000)).toBeNull();
    expect(followCentre(true, [1], 0, 5_000)).toBeNull();
  });

  it("a drag or zoom by the user turns it off; the camera's own moves do not", () => {
    expect(followAfterGesture(true, { originalEvent: new Event("mousedown") })).toBe(false);
    expect(followAfterGesture(true, {})).toBe(true);
    expect(followAfterGesture(false, {})).toBe(false);
  });

  it("is off by default, and leaving the flight or the detail map ends it", () => {
    expect(getStage().follow).toBe(false);
    setScene({ mode: "detail", flights: [], focus: "a" });
    setFollow(true);
    expect(getStage().follow).toBe(true);
    setScene({ mode: "detail", flights: [], focus: "a" });
    expect(getStage().follow).toBe(true);
    setScene({ mode: "detail", flights: [], focus: "b" });
    expect(getStage().follow).toBe(false);
    setFollow(true);
    setScene({ mode: "home", flights: [], focus: "all" });
    expect(getStage().follow).toBe(false);
  });

  it("the inbound focus is off by default and ends the same way", () => {
    expect(getStage().inboundFocus).toBe(false);
    setScene({ mode: "detail", flights: [], focus: "a" });
    setInboundFocus(true);
    setScene({ mode: "detail", flights: [], focus: "a" });
    expect(getStage().inboundFocus).toBe(true);
    setScene({ mode: "detail", flights: [], focus: "b" });
    expect(getStage().inboundFocus).toBe(false);
    setInboundFocus(true);
    setScene({ mode: "home", flights: [], focus: "all" });
    expect(getStage().inboundFocus).toBe(false);
  });
});
