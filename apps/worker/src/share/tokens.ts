/**
 * The design tokens the share page uses, as one TS table so the page's CSS can't
 * drift silently from apps/web/src/styles/tokens.css: test/share-page.test.ts compares every value
 * here with that file. Light is the default; dark applies under `prefers-color-scheme` (no
 * `data-theme` on this page).
 */
export const LIGHT = {
  "--canvas": "#f2f2f7",
  "--card": "#ffffff",
  "--ink": "#1c1c1e",
  "--ink-2": "#636366",
  "--ink-3": "#8e8e93",
  "--hairline": "#d1d1d6",
  "--fill": "color-mix(in srgb, var(--ink) 8%, transparent)",
  "--fill-2": "color-mix(in srgb, var(--ink) 12%, transparent)",
  "--accent": "#007aff",
  "--accent-text": "#0062cc",
  "--ok": "#1d7a35",
  "--ok-bg": "#e4f5e9",
  "--warn": "#9a4b00",
  "--warn-bg": "#fff0d9",
  "--bad": "#c4001a",
  "--bad-bg": "#ffe7e5",
} as const;

/** Only the tokens that differ in dark (the rest are shared). */
export const DARK = {
  "--canvas": "#000000",
  "--card": "#1c1c1e",
  "--ink": "#f2f2f7",
  "--ink-2": "#98989f",
  "--ink-3": "#6c6c70",
  "--hairline": "#38383a",
  "--accent": "#0a84ff",
  "--accent-text": "#409cff",
  "--ok": "#30d158",
  "--ok-bg": "#0f2a17",
  "--warn": "#ffb340",
  "--warn-bg": "#2e2109",
  "--bad": "#ff6961",
  "--bad-bg": "#331311",
} as const;

const decls = (t: Record<string, string>) =>
  Object.entries(t)
    .map(([k, v]) => `${k}:${v}`)
    .join(";");

export const TOKENS_CSS = `:root{${decls(LIGHT)};--px:calc(1rem/17);color-scheme:light dark}@media (prefers-color-scheme:dark){:root{${decls(DARK)}}}`;
