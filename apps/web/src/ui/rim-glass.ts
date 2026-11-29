import { isDarkTheme, onThemeChange } from "../map/palette.ts";
import { glassAllowed as allowed, moreContrast, NOOP, reducedTransparency } from "./layer.ts";
import { easePress, glintX } from "./rim-math.ts";
import { createRimGl } from "./rim-shader.ts";

/*
 * The glass rim on the tab bar and the add button: a WebGL overlay that draws only the edge light
 * (rim-shader.ts) over the CSS glass. It draws on demand: a frame loop runs only while "awake",
 * which is after a pointer event on the element, a change of its style or classes (the lens
 * moving, pressed/dragging), a theme change or a resize, and for 700 ms after each (the lens
 * spring takes 520 ms). An idle bar costs nothing. `onActive(true)` after the first drawn frame
 * lets the CSS hide its own rim; the CSS glass is the fallback.
 */

const AWAKE_MS = 700;

/**
 * Start drawing the rim of `el` into `canvas` (the element's own child canvas). `lens` is the
 * tab bar's selection lens (for the travelling glint), or null. Returns the cleanup. Does nothing
 * when WebGL is unavailable (the CSS glass simply stays).
 */
export function mountRimGlass(
  el: HTMLElement,
  canvas: HTMLCanvasElement,
  lens: HTMLElement | null,
  onActive: (active: boolean) => void,
): () => void {
  let active = false;
  const setActive = (on: boolean) => {
    if (on === active) return;
    active = on;
    onActive(on);
  };

  let wake = NOOP;
  const glass = createRimGl(canvas, {
    onLost: () => setActive(false),
    onRestored: () => wake(),
  });
  if (!glass) return NOOP;

  let raf = 0;
  let until = 0;
  let pointerDown = false;
  let stopWindowEnd = NOOP;
  let press = 0;

  const frame = () => {
    if (glass.lost) return;
    if (!allowed()) {
      glass.clear();
      setActive(false);
      return;
    }
    // Not drawn while the bar is slid away: nothing to see, and the first frame after it comes
    // back is triggered by the class change.
    if (el.classList.contains("sh-chrome--hidden")) return;
    const w = el.clientWidth;
    const h = el.clientHeight;
    if (!w || !h) return;
    glass.resize(w, h, Math.min(window.devicePixelRatio || 1, 2));
    const bar = el.getBoundingClientRect();
    const lensBox =
      lens && !lens.classList.contains("sh-lens--none") ? lens.getBoundingClientRect() : null;
    const pressed = pointerDown || el.classList.contains("is-pressed") || el.matches(":active");
    press = easePress(press, pressed ? 1 : 0);
    glass.draw({ glintX: glintX(lensBox, bar), press, dark: isDarkTheme() });
    setActive(true);
  };

  const tick = () => {
    raf = 0;
    frame();
    const pressed = pointerDown || el.classList.contains("is-pressed");
    // Keep going until the press amount has settled, even past the awake window.
    if (performance.now() < until || press !== (pressed ? 1 : 0)) raf = requestAnimationFrame(tick);
  };
  wake = () => {
    until = performance.now() + AWAKE_MS;
    if (!raf) raf = requestAnimationFrame(tick);
  };

  // One stable function for every listener: `wake` is reset to a no-op on cleanup.
  const poke = () => wake();
  const onDown = (e: PointerEvent) => {
    stopWindowEnd();
    pointerDown = true;
    wake();
    const onWindowEnd = (event: PointerEvent) => {
      if (event.pointerId === e.pointerId) onUp();
    };
    stopWindowEnd = () => {
      window.removeEventListener("pointerup", onWindowEnd);
      window.removeEventListener("pointercancel", onWindowEnd);
      stopWindowEnd = NOOP;
    };
    window.addEventListener("pointerup", onWindowEnd);
    window.addEventListener("pointercancel", onWindowEnd);
  };
  function onUp() {
    pointerDown = false;
    wake();
    stopWindowEnd();
  }
  el.addEventListener("pointerdown", onDown, { passive: true });
  el.addEventListener("pointermove", poke, { passive: true });
  el.addEventListener("pointerup", onUp, { passive: true });
  el.addEventListener("pointercancel", onUp, { passive: true });

  // The lens moves through `--i` on the bar (and `--lens-x` on the lens while dragged); pressed
  // and dragging are classes. Our own `is-rim` class also lands here, which wakes one more window.
  const mo = new MutationObserver(poke);
  mo.observe(el, { attributeFilter: ["style", "class"] });
  if (lens) mo.observe(lens, { attributeFilter: ["style", "class"] });
  const ro = new ResizeObserver(poke);
  ro.observe(el);
  const offTheme = onThemeChange(poke);
  reducedTransparency?.addEventListener("change", poke);
  moreContrast?.addEventListener("change", poke);

  wake();

  return () => {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    wake = NOOP;
    stopWindowEnd();
    el.removeEventListener("pointerdown", onDown);
    el.removeEventListener("pointermove", poke);
    el.removeEventListener("pointerup", onUp);
    el.removeEventListener("pointercancel", onUp);
    mo.disconnect();
    ro.disconnect();
    offTheme();
    reducedTransparency?.removeEventListener("change", poke);
    moreContrast?.removeEventListener("change", poke);
    glass.dispose();
  };
}
