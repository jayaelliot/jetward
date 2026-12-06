import { describe, expect, it } from "vitest";
import {
  pickDetent,
  project,
  releaseVelocity,
  rubber,
  shouldDismissModal,
  springSettled,
  springStep,
} from "../src/shell/sheet-physics.ts";

describe("rubber", () => {
  it("passes through inside the bounds", () => {
    expect(rubber(50, 0, 100)).toBe(50);
  });
  it("resists past either bound with |overshoot|^0.75", () => {
    expect(rubber(-16, 0, 100)).toBeCloseTo(-8, 6);
    expect(rubber(116, 0, 100)).toBeCloseTo(108, 6);
  });
});

describe("project", () => {
  it("coasts ~499x the velocity in seconds", () => {
    expect(project(100, 0)).toBe(100);
    expect(project(100, 1000)).toBeCloseTo(100 + 499, 0);
  });
});

describe("pickDetent", () => {
  const detents = [60, 500]; // high, low (home)
  it("takes the nearest projected detent for a slow release", () => {
    expect(pickDetent(200, 0, detents)).toBe(0);
    expect(pickDetent(400, 0, detents)).toBe(1);
  });
  it("lets a gentle push carry past the midpoint", () => {
    // 260 is nearer the top, but 300 px/s projects to ~410.
    expect(pickDetent(260, 300, detents)).toBe(1);
  });
  it("sends a flick one detent in its direction", () => {
    expect(pickDetent(480, -450, detents)).toBe(0);
    expect(pickDetent(80, 450, detents)).toBe(1);
  });
  it("stays at the end detent when a flick has nowhere to go", () => {
    expect(pickDetent(500, 2000, detents)).toBe(1);
    expect(pickDetent(60, -2000, detents)).toBe(0);
  });
  it("works whatever order the detents come in", () => {
    expect(pickDetent(480, -450, [500, 60])).toBe(1);
  });
});

describe("dismiss rules", () => {
  it("modal: past 25% of the height or a 900 px/s flick", () => {
    expect(shouldDismissModal(200, 0, 800)).toBe(false);
    expect(shouldDismissModal(201, 0, 800)).toBe(true);
    expect(shouldDismissModal(40, 901, 800)).toBe(true);
  });
});

function settle(y: number, v: number, target: number, damping?: number) {
  let s = { y, v };
  let frames = 0;
  let overshoot = 0;
  const dir = Math.sign(target - y);
  while (!springSettled(s, target) && frames < 600) {
    s = springStep(s, target, 16, damping);
    overshoot = Math.max(overshoot, (s.y - target) * dir);
    frames++;
  }
  return { s, frames, overshoot };
}

describe("springStep", () => {
  it("settles a critically damped spring without overshoot in about the response time", () => {
    const { s, frames, overshoot } = settle(0, 0, 400, 1);
    expect(springSettled(s, 400)).toBe(true);
    expect(overshoot).toBeLessThanOrEqual(0.01);
    expect(frames * 16).toBeLessThan(900);
  });
  it("lets a fast release overshoot a little (ζ 0.86) and still settle", () => {
    const { s, overshoot } = settle(0, 3000, 400);
    expect(springSettled(s, 400)).toBe(true);
    expect(overshoot).toBeGreaterThan(0);
  });
  it("is the same whether stepped in one 32 ms frame or two 16 ms frames", () => {
    const one = springStep({ y: 0, v: 0 }, 100, 32, 1);
    const two = springStep(springStep({ y: 0, v: 0 }, 100, 16, 1), 100, 16, 1);
    expect(one.y).toBeCloseTo(two.y, 6);
    expect(one.v).toBeCloseTo(two.v, 6);
  });
  it("clamps a stalled frame to 32 ms", () => {
    expect(springStep({ y: 0, v: 0 }, 100, 500, 1)).toEqual(springStep({ y: 0, v: 0 }, 100, 32, 1));
  });
  it("starts from the release velocity", () => {
    const s = springStep({ y: 0, v: -500 }, 100, 8, 1);
    expect(s.y).toBeLessThan(0);
  });
});

describe("releaseVelocity", () => {
  it("uses only the last 100 ms of samples", () => {
    const samples = [
      { t: 0, y: 0 },
      { t: 900, y: 0 },
      { t: 950, y: 25 },
      { t: 1000, y: 50 },
    ];
    expect(releaseVelocity(samples, 1000)).toBeCloseTo(500, 6);
  });
  it("is 0 with too few samples", () => {
    expect(releaseVelocity([{ t: 0, y: 0 }], 10)).toBe(0);
    expect(releaseVelocity([], 10)).toBe(0);
  });
});
