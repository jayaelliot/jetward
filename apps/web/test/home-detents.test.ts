import { describe, expect, it } from "vitest";
import {
  claimGesture,
  creditHidden,
  detentList,
  detentNames,
  detentY,
  replayStep,
  shouldDismissDetail,
  tabClearance,
  toggled,
} from "../src/shell/home-detents.ts";
import {
  animateSpring,
  pickDetent,
  springSettled,
  springStep,
} from "../src/shell/sheet-physics.ts";

const iphone = { height: 844, safeTop: 47 };

describe("home detents", () => {
  it("low at 53% of the frame, high 8 px under the safe area", () => {
    expect(detentY("low", iphone)).toBe(447);
    expect(detentY("high", iphone)).toBe(55);
    expect(detentList(iphone)).toEqual([447, 55]);
  });
  it("is recomputed from the name after a resize", () => {
    expect(detentY("low", { height: 568, safeTop: 20 })).toBe(301);
    expect(detentY("high", { height: 568, safeTop: 20 })).toBe(28);
  });
  it("rises on short screens until the first row clears the tab bar", () => {
    // 320 x 568: header + first row + clearance = 300 px of sheet.
    expect(detentY("low", { height: 568, safeTop: 20, peek: 300 })).toBe(268);
    // A tall phone keeps its 53 %: the peek already fits.
    expect(detentY("low", { height: 844, safeTop: 47, peek: 300 })).toBe(447);
    // Capped: the map keeps 36 % of the frame however much the content wants.
    expect(detentY("low", { height: 568, safeTop: 20, peek: 500 })).toBe(204);
  });
  it("adds the tab bar and 8 px of air below the peek", () => {
    expect(tabClearance(0)).toBe(82);
    expect(tabClearance(34)).toBe(92);
  });
  it("never puts the low detent above the high one", () => {
    expect(detentY("low", { height: 40, safeTop: 30 })).toBe(38);
  });
  it("toggles between the two", () => {
    expect(toggled("low")).toBe("high");
    expect(toggled("high")).toBe("low");
  });
});

describe("detail detents", () => {
  it("low at 28 % of the frame: about 236 px at 844", () => {
    expect(detentY("low", iphone, "detail")).toBe(236);
    expect(detentY("high", iphone, "detail")).toBe(55);
    expect(detentList(iphone, "detail")).toEqual([236, 55]);
  });
  it("the home list's lowered detent shows the whole header above the tab bar", () => {
    // grabber + header (about 70) + tab bar clearance (92 with a 34 px home indicator)
    const minShow = 70 + tabClearance(34);
    expect(detentY("min", { ...iphone, minShow }, "home")).toBe(844 - minShow);
    // Never lower than the 128 px floor.
    expect(detentY("min", { ...iphone, minShow: 40 }, "home")).toBe(844 - 128);
  });
  it("a lowerable sheet adds a lowered detent 128 px above the bottom, in list order", () => {
    expect(detentY("min", iphone, "detail")).toBe(844 - 128);
    expect(detentList(iphone, "detail", true)).toEqual([236, 55, 716]);
    expect(detentNames(true)).toEqual(["low", "high", "min"]);
    // The flights list gets it too; neither does without `lowerable`.
    expect(detentList(iphone, "home", true)).toHaveLength(3);
    expect(detentList(iphone, "home", false)).toHaveLength(2);
    expect(detentNames(false)).toEqual(["low", "high"]);
  });
  it("lowered comes back to low on a grabber tap; a body drag moves it", () => {
    expect(toggled("min")).toBe("low");
    expect(claimGesture("body", "min", 0, 20, 0)).toBe("drag");
  });
  it("ignores the home peek", () => {
    expect(detentY("low", { ...iphone, peek: 700 }, "detail")).toBe(236);
  });
  it("dismisses past 120 px below the low detent, or on a fast flick down from it", () => {
    expect(shouldDismissDetail(236 + 121, 236, "low", 0)).toBe(true);
    expect(shouldDismissDetail(236 + 100, 236, "low", 0)).toBe(false);
    expect(shouldDismissDetail(250, 236, "low", 950)).toBe(true);
    expect(shouldDismissDetail(250, 236, "low", 500)).toBe(false);
    // A flick down from the high detent only brings it back to low.
    expect(shouldDismissDetail(150, 236, "high", 1500)).toBe(false);
  });
});

describe("claimGesture", () => {
  it("waits inside the slop: 4 px on handles, 8 px on the body", () => {
    expect(claimGesture("handle", "low", 0, 3, 0)).toBe("wait");
    expect(claimGesture("handle", "low", 0, 5, 0)).toBe("drag");
    expect(claimGesture("body", "low", 0, 7, 0)).toBe("wait");
    expect(claimGesture("body", "low", 0, -9, 0)).toBe("drag");
  });
  it("lets mostly sideways gestures go", () => {
    expect(claimGesture("body", "low", 10, 4, 0)).toBe("release");
    expect(claimGesture("handle", "high", -9, 2, 0)).toBe("release");
  });
  it("at the high detent the body scrolls, except a pull down from the top", () => {
    expect(claimGesture("body", "high", 0, -12, 0)).toBe("release");
    expect(claimGesture("body", "high", 0, 12, 40)).toBe("release");
    expect(claimGesture("body", "high", 0, 12, 0)).toBe("drag");
    expect(claimGesture("handle", "high", 0, -12, 40)).toBe("drag");
  });
});

describe("release on the home detents", () => {
  const [low, high] = detentList(iphone);
  it("a slow drop settles on the nearest detent after projection", () => {
    expect(pickDetent(230, 0, [low, high])).toBe(1);
    expect(pickDetent(270, 0, [low, high])).toBe(0);
  });
  it("a flick goes its way even from near the other detent", () => {
    expect(pickDetent(420, -600, [low, high])).toBe(1);
    expect(pickDetent(80, 600, [low, high])).toBe(0);
  });
  it("the spring lands on the detent from a fast release without big overshoot", () => {
    let s = { y: 300, v: -2500 };
    let minY = s.y;
    for (let i = 0; i < 200 && !springSettled(s, high); i++) {
      s = springStep(s, high, 16);
      minY = Math.min(minY, s.y);
    }
    expect(springSettled(s, high)).toBe(true);
    expect(high - minY).toBeLessThan(40);
  });
  it("animateSpring reports frames and ends exactly on the target", async () => {
    const frames: number[] = [];
    let t = 0;
    const raf = (cb: FrameRequestCallback) => {
      t += 16;
      return setTimeout(() => cb(t), 0) as unknown as number;
    };
    const g = globalThis as unknown as {
      requestAnimationFrame: typeof raf;
      cancelAnimationFrame: (id: number) => void;
      performance: { now(): number };
    };
    const saved = { raf: g.requestAnimationFrame, caf: g.cancelAnimationFrame };
    g.requestAnimationFrame = raf;
    g.cancelAnimationFrame = (id) => clearTimeout(id);
    const nowSpy = g.performance.now;
    g.performance.now = () => 0;
    await new Promise<void>((done) =>
      animateSpring({ y: low, v: 0 }, high, (y) => frames.push(y), done),
    );
    g.requestAnimationFrame = saved.raf;
    g.cancelAnimationFrame = saved.caf;
    g.performance.now = nowSpy;
    expect(frames.at(-1)).toBe(high);
    expect(frames.length).toBeGreaterThan(5);
  });
});

describe("creditHidden", () => {
  it("hides the credit once the sheet covers more than 75% of the frame", () => {
    expect(creditHidden(506, 844)).toBe(false);
    expect(creditHidden(200, 844)).toBe(true);
  });
});

describe("replay detent (detail only, requested by the profile replay)", () => {
  it("sits at half the frame: 422 px at 844, between low (236) and the lowered detent", () => {
    expect(detentY("replay", iphone, "detail")).toBe(422);
    expect(detentY("low", iphone, "detail")).toBeLessThan(422);
    expect(detentY("min", iphone, "detail")).toBeGreaterThan(422);
  });
  it("is not one of the detents a drag can settle on", () => {
    expect(detentNames(true)).not.toContain("replay");
    expect(detentList(iphone, "detail", true)).toHaveLength(3);
  });
  it("never rises above the low detent or drops below the lowered one on tiny frames", () => {
    for (const height of [200, 320, 568, 667, 926, 1400]) {
      const m = { height, safeTop: 20 };
      const y = detentY("replay", m, "detail");
      expect(y).toBeGreaterThanOrEqual(detentY("low", m, "detail"));
      expect(y).toBeLessThanOrEqual(detentY("min", m, "detail"));
    }
    expect(detentY("replay", { height: 568, safeTop: 20 }, "detail")).toBe(284);
  });
  it("a grabber tap on it comes back to low", () => {
    expect(toggled("replay")).toBe("low");
  });
  it("a request springs to it and remembers where the sheet was", () => {
    expect(replayStep("replay", "low", null)).toEqual({ goto: "replay", returnTo: "low" });
    expect(replayStep("replay", "high", null)).toEqual({ goto: "replay", returnTo: "high" });
    expect(replayStep("replay", "min", null)).toEqual({ goto: "replay", returnTo: "min" });
  });
  it("asking again while there keeps the first memory", () => {
    expect(replayStep("replay", "replay", "high")).toEqual({ goto: null, returnTo: "high" });
  });
  it("null springs back to the remembered detent and forgets it", () => {
    expect(replayStep(null, "replay", "high")).toEqual({ goto: "high", returnTo: null });
  });
  it("null does nothing once the user has moved the sheet (memory cleared, or left replay)", () => {
    expect(replayStep(null, "replay", null)).toEqual({ goto: null, returnTo: null });
    expect(replayStep(null, "low", "high")).toEqual({ goto: null, returnTo: null });
  });
});
