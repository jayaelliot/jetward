import { useEffect, useRef, useState } from "preact/hooks";

/**
 * A tiny observable: a set of listeners and an `emit`. It owns only the subscriber plumbing; each
 * module keeps its own state, its no-op guards and the moments it emits.
 *
 * Two emit policies, because the modules this replaced differed and must keep doing so:
 * - live (default): iterates the set itself, so a listener removed during an emit that has not
 *   run yet is skipped and one added during the emit is also called.
 * - `snapshot: true`: iterates a copy taken when the emit starts (nothing is called for an empty
 *   set), so changes made by listeners only apply to the next emit.
 */
export interface Observable<A extends unknown[] = []> {
  /** Adds a listener; the returned function removes it. */
  subscribe(fn: (...args: A) => void): () => void;
  emit(...args: A): void;
  readonly size: number;
}

export function createObservable<A extends unknown[] = []>(
  options: { snapshot?: boolean } = {},
): Observable<A> {
  const subs = new Set<(...args: A) => void>();
  const snapshot = options.snapshot === true;
  return {
    subscribe(fn) {
      subs.add(fn);
      return () => void subs.delete(fn);
    },
    emit(...args) {
      if (snapshot) {
        if (subs.size === 0) return;
        for (const fn of [...subs]) fn(...args);
      } else {
        for (const fn of subs) fn(...args);
      }
    },
    get size() {
      return subs.size;
    },
  };
}

/**
 * Subscribes `fn`. With `sync` it is also called once right after subscribing (the "check now"
 * that catches a change between render and effect); without it nothing is called until the next
 * emit. Returns the unsubscribe.
 */
export function subscribeWith(obs: Observable, fn: () => void, sync: boolean): () => void {
  const off = obs.subscribe(fn);
  if (sync) fn();
  return off;
}

/** Runs `fn` on every emit while the component is mounted; `sync` as in `subscribeWith`. */
export function useSubscription(obs: Observable, fn: () => void, sync = true): void {
  const fnRef = useRef(fn);
  fnRef.current = fn;
  useEffect(() => subscribeWith(obs, () => fnRef.current(), sync), [obs, sync]);
}

/**
 * Component state that follows `get()`: the value at render, then re-read on every emit (and,
 * with `sync`, once right after subscribing). The setter takes a function so a function-valued
 * `T` is stored as is.
 */
export function useObservableValue<T>(obs: Observable, get: () => T, sync = true): T {
  const getRef = useRef(get);
  getRef.current = get;
  const [v, setV] = useState(() => get());
  useSubscription(obs, () => setV(() => getRef.current()), sync);
  return v;
}
