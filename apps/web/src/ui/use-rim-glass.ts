import type { RefObject } from "preact";
import { useEffect, useState } from "preact/hooks";

/**
 * True once the element's WebGL rim has drawn a frame (so the CSS rim can step aside), false
 * again if it stops (context lost, reduced transparency, more contrast). `lens` is the tab bar's
 * selection lens for the travelling glint; the add button passes null. The module is imported
 * lazily so the shader code stays out of the first paint.
 */
export function useRimGlass(
  el: RefObject<HTMLElement | null>,
  canvas: RefObject<HTMLCanvasElement | null>,
  lens: RefObject<HTMLElement | null> | null,
  enabled = true,
): boolean {
  const [active, setActive] = useState(false);
  useEffect(() => {
    const e = el.current;
    const c = canvas.current;
    if (!enabled || !e || !c) return;
    let stop = () => {};
    let gone = false;
    void import("./rim-glass.ts")
      .then((m) => {
        if (!gone) stop = m.mountRimGlass(e, c, lens?.current ?? null, setActive);
      })
      .catch(() => {});
    return () => {
      gone = true;
      stop();
      setActive(false);
    };
  }, [el, canvas, lens, enabled]);
  return active;
}
