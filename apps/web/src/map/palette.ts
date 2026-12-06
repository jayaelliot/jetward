import type { MapPalette } from "./basemap-style.ts";
import type { VisaPalette } from "./visa-layers.ts";

/*
 * Map colours from the design tokens. A custom property's computed value is
 * still the token text (`color-mix(...)`, `var(...)`), which MapLibre can't parse, so each token
 * is resolved through the browser: an element's computed colour, then one canvas pixel, which
 * always comes back as plain sRGB bytes.
 */

const TOKENS: Record<keyof MapPalette, string> = {
  sea: "--map-sea",
  land: "--map-land",
  line: "--map-line",
  grid: "--map-grid",
  label: "--map-label",
  labelStrong: "--map-label-strong",
  halo: "--map-halo",
  route: "--map-route",
  routeTodo: "--map-route-todo",
  aptFill: "--map-apt-fill",
  aptRing: "--map-apt-ring",
};

/** Light-theme values, used only if the browser can't resolve a token (no canvas, tests). */
const FALLBACK: MapPalette = {
  sea: "#e2e6eb",
  land: "#fafafa",
  line: "#cbd0d6",
  grid: "rgba(28, 28, 30, 0.06)",
  label: "#636366",
  labelStrong: "#1c1c1e",
  halo: "#fafafa",
  route: "#007aff",
  routeTodo: "#76767a",
  aptFill: "#ffffff",
  aptRing: "#1c1c1e",
};

let ctx: CanvasRenderingContext2D | null | undefined;

function pixel(css: string): string | null {
  if (ctx === undefined) {
    const c = document.createElement("canvas");
    c.width = 1;
    c.height = 1;
    ctx = c.getContext("2d", { willReadFrequently: true });
  }
  if (!ctx) return null;
  ctx.clearRect(0, 0, 1, 1);
  ctx.fillStyle = "#000";
  ctx.fillStyle = css;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
  if (r == null || g == null || b == null || a == null) return null;
  if (a === 255) return `#${[r, g, b].map((n) => n.toString(16).padStart(2, "0")).join("")}`;
  return `rgba(${r}, ${g}, ${b}, ${(a / 255).toFixed(3)})`;
}

/** Resolve each named token to plain sRGB for the theme that applies right now. */
function readTokens<K extends string>(
  tokens: Record<K, string>,
  fallback: Record<K, string>,
  root: HTMLElement,
): Record<K, string> {
  const probe = document.createElement("span");
  probe.style.cssText = "position:absolute;width:0;height:0;overflow:hidden;visibility:hidden";
  root.appendChild(probe);
  const out = { ...fallback };
  try {
    for (const key of Object.keys(tokens) as K[]) {
      probe.style.color = "";
      probe.style.color = `var(${tokens[key]})`;
      const computed = getComputedStyle(probe).color;
      const resolved = computed ? pixel(computed) : null;
      if (resolved) out[key] = resolved;
    }
  } finally {
    probe.remove();
  }
  return out;
}

/** Read the map palette for the theme that applies right now (data-theme or the device). */
export function readMapPalette(root: HTMLElement = document.documentElement): MapPalette {
  return readTokens(TOKENS, FALLBACK, root);
}

const VISA_TOKENS: Record<keyof VisaPalette, string> = {
  sea: "--map-sea",
  land: "--map-land",
  halo: "--map-halo",
  accent: "--accent",
  free: "--entry-free",
  home: "--entry-home",
  easy: "--entry-easy",
  req: "--entry-req",
  none: "--entry-none",
  reqFocus: "--entry-req-focus",
  noneFocus: "--entry-none-focus",
};

/** Light-theme values, used only if the browser can't resolve a token. */
const VISA_FALLBACK: VisaPalette = {
  sea: "#e2e6eb",
  land: "#fafafa",
  halo: "#fafafa",
  accent: "#007aff",
  free: "#0e6f6a",
  home: "#073f3c",
  easy: "#7dbdb6",
  req: "#aab1ba",
  none: "#cf9a8f",
  reqFocus: "#6b7480",
  noneFocus: "#b5654f",
};

/** The Where-can-I-go map's colours: the `--entry-*` tiers plus the sea, land and ring colours. */
export function readVisaPalette(root: HTMLElement = document.documentElement): VisaPalette {
  return readTokens(VISA_TOKENS, VISA_FALLBACK, root);
}

/** One token as 0-1 RGB (the glass shader's tint), or null if the browser can't resolve it. */
export function readTokenRgb(token: string): [number, number, number] | null {
  const probe = document.createElement("span");
  probe.style.cssText = "position:absolute;width:0;height:0;overflow:hidden;visibility:hidden";
  probe.style.color = `var(${token})`;
  document.documentElement.appendChild(probe);
  try {
    const px = pixel(getComputedStyle(probe).color);
    const m = px ? /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/.exec(px) : null;
    if (!m) return null;
    const ch = (i: number) => Number.parseInt(m[i] ?? "0", 16) / 255;
    return [ch(1), ch(2), ch(3)];
  } finally {
    probe.remove();
  }
}

const DARK_QUERY = "(prefers-color-scheme: dark)";

/** The theme setting (data-theme on <html>) wins; "system" leaves it unset. */
export function isDarkTheme(): boolean {
  const theme = document.documentElement.getAttribute("data-theme");
  if (theme === "dark") return true;
  if (theme === "light") return false;
  return matchMedia(DARK_QUERY).matches;
}

/** Call `fn` whenever the theme may have changed (setting or device). Returns an unsubscribe. */
export function onThemeChange(fn: () => void): () => void {
  const mq = matchMedia(DARK_QUERY);
  const contrast = matchMedia("(prefers-contrast: more)");
  const obs = new MutationObserver(fn);
  obs.observe(document.documentElement, { attributeFilter: ["data-theme"] });
  mq.addEventListener("change", fn);
  contrast.addEventListener("change", fn);
  return () => {
    obs.disconnect();
    mq.removeEventListener("change", fn);
    contrast.removeEventListener("change", fn);
  };
}
