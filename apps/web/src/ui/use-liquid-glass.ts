import type { RefObject } from "preact";
import { useEffect, useState } from "preact/hooks";

/**
 * True once the button's WebGL glass has drawn a frame (so the CSS glass can step aside), false
 * again if it stops (context lost, no map, reduced transparency). The module is imported lazily:
 * buttons that are not over the map never load the shader code.
 */
export function useLiquidGlass(
  button: RefObject<HTMLElement | null>,
  canvas: RefObject<HTMLCanvasElement | null>,
  enabled: boolean,
): boolean {
  const [active, setActive] = useState(false);
  useEffect(() => {
    const b = button.current;
    const c = canvas.current;
    if (!enabled || !b || !c) return;
    let stop = () => {};
    let gone = false;
    void import("./liquid-glass.ts")
      .then((m) => {
        if (!gone) stop = m.mountLiquidGlass(b, c, setActive);
      })
      .catch(() => {});
    return () => {
      gone = true;
      stop();
      setActive(false);
    };
  }, [button, canvas, enabled]);
  return active;
}
