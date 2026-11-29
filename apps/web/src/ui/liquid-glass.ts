import { isDarkTheme, onThemeChange, readTokenRgb } from "../map/palette.ts";
import { getStageCanvas, onStageFrame, requestStageFrame } from "../map/stage.ts";
import { glassRegion } from "./glass-region.ts";
import { createGlassGl } from "./glass-shader.ts";
import { glassAllowed as allowed, NOOP } from "./layer.ts";

/*
 * Liquid glass on a button over the map: on every map frame, copy the map pixels under the button
 * (plus a margin) into a small 2D canvas and let the shader refract that copy. The CSS glass stays
 * in the markup as the fallback; `onActive(true)` after the first drawn frame hides it.
 */

const PAD = 40;
/** How much of the `--glass-solid` colour is mixed in, so the icon stays legible on either map. */
const TINT_LIGHT = 0.3;
const TINT_DARK = 0.4;

/**
 * Start refracting the map under `button` into `canvas` (the button's own child canvas).
 * Returns the cleanup. Does nothing when WebGL is unavailable (the CSS glass simply stays).
 */
export function mountLiquidGlass(
  button: HTMLElement,
  canvas: HTMLCanvasElement,
  onActive: (active: boolean) => void,
): () => void {
  const copy = document.createElement("canvas");
  const cctx = copy.getContext("2d");
  let active = false;
  const setActive = (on: boolean) => {
    if (on === active) return;
    active = on;
    onActive(on);
  };

  const glass = cctx
    ? createGlassGl(canvas, {
        onLost: () => setActive(false),
        onRestored: requestStageFrame,
      })
    : null;
  if (!cctx || !glass) return NOOP;

  let tint = readTokenRgb("--glass-solid") ?? [0.97, 0.97, 0.98];
  let tintAmt = isDarkTheme() ? TINT_DARK : TINT_LIGHT;

  const frame = () => {
    const stage = getStageCanvas();
    const w = button.offsetWidth;
    const h = button.offsetHeight;
    if (!stage || glass.lost || !allowed() || !w || !h || !stage.clientWidth || !stage.width) {
      setActive(false);
      return;
    }
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    // offsetWidth ignores the press-scale transform, so centre the box on the live rect instead.
    const br = button.getBoundingClientRect();
    const cr = stage.getBoundingClientRect();
    const region = glassRegion(
      {
        left: br.left + br.width / 2 - w / 2 - cr.left,
        top: br.top + br.height / 2 - h / 2 - cr.top,
        width: w,
        height: h,
      },
      PAD,
      stage.width / stage.clientWidth,
      stage.width,
      stage.height,
      dpr,
    );
    if (!region) {
      setActive(false);
      return;
    }
    glass.resize(w, h, dpr);
    const cw = Math.round((w + PAD * 2) * dpr);
    const ch = Math.round((h + PAD * 2) * dpr);
    if (copy.width !== cw || copy.height !== ch) {
      copy.width = cw;
      copy.height = ch;
    } else {
      cctx.clearRect(0, 0, cw, ch);
    }
    // The map draws nothing past the flat world's edge (above the north pole, below the south
    // one): the container's own colour shows through there, so lay it under the copy, or the
    // glass refracts transparent black (a dark disc over the Visa map's top margin).
    const under = getComputedStyle(stage.closest(".ms-stage") ?? stage).backgroundColor;
    if (under && under !== "rgba(0, 0, 0, 0)" && under !== "transparent") {
      cctx.fillStyle = under;
      cctx.fillRect(0, 0, cw, ch);
    }
    cctx.drawImage(
      stage,
      region.sx,
      region.sy,
      region.sw,
      region.sh,
      region.dx,
      region.dy,
      region.dw,
      region.dh,
    );
    glass.draw(copy, PAD, tint, tintAmt);
    setActive(true);
  };

  const offFrame = onStageFrame(frame);
  const offTheme = onThemeChange(() => {
    tint = readTokenRgb("--glass-solid") ?? tint;
    tintAmt = isDarkTheme() ? TINT_DARK : TINT_LIGHT;
    requestStageFrame();
  });
  // An idle map draws nothing: ask for the first frame.
  requestStageFrame();

  return () => {
    offFrame();
    offTheme();
    glass.dispose();
  };
}
