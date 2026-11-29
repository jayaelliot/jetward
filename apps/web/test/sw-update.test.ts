import { describe, expect, it } from "vitest";
import { shouldReloadOnControllerChange } from "../src/lib/sw-update.ts";

describe("shouldReloadOnControllerChange", () => {
  it("first install: skips the first change only, then reloads on later ones", () => {
    const first = shouldReloadOnControllerChange({ hadController: false });
    expect(first.reload).toBe(false);
    const second = shouldReloadOnControllerChange(first.next);
    expect(second.reload).toBe(true);
    expect(shouldReloadOnControllerChange(second.next).reload).toBe(true);
  });

  it("an existing controller always reloads", () => {
    const r = shouldReloadOnControllerChange({ hadController: true });
    expect(r.reload).toBe(true);
    expect(r.next.hadController).toBe(true);
  });
});
