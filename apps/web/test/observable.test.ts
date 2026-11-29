import { describe, expect, it, vi } from "vitest";
import { createObservable, subscribeWith } from "../src/lib/observable.ts";

describe("createObservable", () => {
  it("calls every listener on emit and stops after unsubscribe", () => {
    const o = createObservable();
    const a = vi.fn();
    const b = vi.fn();
    const offA = o.subscribe(a);
    o.subscribe(b);
    o.emit();
    offA();
    o.emit();
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(2);
    expect(o.size).toBe(1);
  });

  it("does not call a listener on subscribe, and the unsubscribe returns nothing", () => {
    const o = createObservable();
    const a = vi.fn();
    const off = o.subscribe(a);
    expect(a).not.toHaveBeenCalled();
    expect(off()).toBeUndefined();
    expect(off()).toBeUndefined();
    expect(o.size).toBe(0);
  });

  it("subscribing the same function twice keeps one entry", () => {
    const o = createObservable();
    const a = vi.fn();
    o.subscribe(a);
    o.subscribe(a);
    o.emit();
    expect(a).toHaveBeenCalledTimes(1);
    expect(o.size).toBe(1);
  });

  it("passes emit arguments to listeners", () => {
    const o = createObservable<[string, number]>();
    const a = vi.fn();
    o.subscribe(a);
    o.emit("x", 2);
    expect(a).toHaveBeenCalledWith("x", 2);
  });

  it("live emit: a listener removed mid-emit is skipped, one added mid-emit is called", () => {
    const o = createObservable();
    const calls: string[] = [];
    const late = () => calls.push("late");
    const added = () => calls.push("added");
    let offLate = () => {};
    o.subscribe(() => {
      calls.push("first");
      offLate();
      o.subscribe(added);
    });
    offLate = o.subscribe(late);
    o.emit();
    expect(calls).toEqual(["first", "added"]);
  });

  it("snapshot emit: a listener removed mid-emit still runs, one added mid-emit waits", () => {
    const o = createObservable({ snapshot: true });
    const calls: string[] = [];
    const late = () => calls.push("late");
    const added = () => calls.push("added");
    let offLate = () => {};
    let addedOnce = false;
    o.subscribe(() => {
      calls.push("first");
      offLate();
      if (!addedOnce) {
        addedOnce = true;
        o.subscribe(added);
      }
    });
    offLate = o.subscribe(late);
    o.emit();
    expect(calls).toEqual(["first", "late"]);
    o.emit();
    expect(calls).toEqual(["first", "late", "first", "added"]);
  });

  it("snapshot emit with no listeners does nothing, and still delivers arguments", () => {
    const o = createObservable<[number]>({ snapshot: true });
    expect(() => o.emit(1)).not.toThrow();
    const a = vi.fn();
    o.subscribe(a);
    o.emit(3);
    expect(a).toHaveBeenCalledWith(3);
  });

  it("keeps channels separate", () => {
    const state = createObservable();
    const status = createObservable();
    const a = vi.fn();
    const b = vi.fn();
    state.subscribe(a);
    status.subscribe(b);
    state.emit();
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).not.toHaveBeenCalled();
  });
});

describe("subscribeWith", () => {
  it("sync: calls once right after subscribing, then on every emit", () => {
    const o = createObservable();
    const fn = vi.fn();
    const off = subscribeWith(o, fn, true);
    expect(fn).toHaveBeenCalledTimes(1);
    o.emit();
    expect(fn).toHaveBeenCalledTimes(2);
    off();
    o.emit();
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it("sync: the first call sees the listener already subscribed", () => {
    const o = createObservable();
    let sizeAtCall = -1;
    subscribeWith(
      o,
      () => {
        sizeAtCall = o.size;
      },
      true,
    );
    expect(sizeAtCall).toBe(1);
  });

  it("no sync: silent until the first emit", () => {
    const o = createObservable();
    const fn = vi.fn();
    const off = subscribeWith(o, fn, false);
    expect(fn).not.toHaveBeenCalled();
    o.emit();
    expect(fn).toHaveBeenCalledTimes(1);
    off();
    o.emit();
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
