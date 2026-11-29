import { describe, expect, it } from "vitest";
import css from "../src/styles/tokens.css?raw";

/*
 * Contrast guard for the design tokens. The pairs are computed from the values in
 * tokens.css, so a token change that drops text under 4.5:1 or UI under 3:1 fails here. The
 * "spec" column is the recorded ratio; a drift of more than 0.05 means the table below needs
 * updating along with the token.
 */

type Vars = Record<string, string>;
type Rgba = [number, number, number, number];

const src = `\n${css.replace(/\/\*[\s\S]*?\*\//g, "")}`;

function block(re: RegExp, group = 1): Vars {
  const m = re.exec(src);
  const body = m?.[group];
  if (body === undefined) throw new Error(`block not found: ${re}`);
  const out: Vars = {};
  for (const decl of body.split(";")) {
    const i = decl.indexOf(":");
    if (i < 0) continue;
    const name = decl.slice(0, i).trim();
    if (name) out[name] = decl.slice(i + 1).trim();
  }
  return out;
}

const light = block(/\n:root \{([^}]*)\}/);
const darkMedia = block(
  /@media \(prefers-color-scheme: dark\) \{\s*:root:not\(\[data-theme="light"\]\) \{([^}]*)\}/,
);
const darkExplicit = block(/\n:root\[data-theme="dark"\] \{([^}]*)\}/);
const moreRe =
  /@media \(prefers-contrast: more\) \{\s*:root \{([^}]*)\}\s*:root\[data-theme="dark"\] \{([^}]*)\}/;
const moreLight = block(moreRe, 1);
const moreDarkExplicit = block(moreRe, 2);
const moreDarkMedia = block(
  /@media \(prefers-contrast: more\) and \(prefers-color-scheme: dark\) \{\s*:root:not\(\[data-theme="light"\]\) \{([^}]*)\}/,
);

const themes = {
  light,
  dark: { ...light, ...darkMedia },
  lightMore: { ...light, ...moreLight },
  darkMore: { ...light, ...darkMedia, ...moreDarkMedia },
};

function color(value: string, vars: Vars, depth = 0): Rgba {
  if (depth > 8) throw new Error(`var loop at ${value}`);
  const v = value.trim();
  const ref = /^var\((--[\w-]+)\)$/.exec(v);
  if (ref?.[1]) {
    const next = vars[ref[1]];
    if (next === undefined) throw new Error(`unknown ${ref[1]}`);
    return color(next, vars, depth + 1);
  }
  const hex = /^#([0-9a-f]{6})$/i.exec(v);
  if (hex?.[1]) {
    const n = Number.parseInt(hex[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1];
  }
  const rgb = /^rgb\((\d+) (\d+) (\d+)(?: \/ ([\d.]+))?\)$/.exec(v);
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), Number(rgb[4] ?? 1)];
  const mix = /^color-mix\(in srgb, (.+) (\d+(?:\.\d+)?)%, transparent\)$/.exec(v);
  if (mix?.[1] && mix[2]) {
    const [r, g, b, a] = color(mix[1], vars, depth + 1);
    return [r, g, b, a * (Number(mix[2]) / 100)];
  }
  throw new Error(`can't parse colour ${v}`);
}

/** Paint `top` over an opaque `under` (sRGB, as browsers composite). */
function over(top: Rgba, under: Rgba): Rgba {
  const a = top[3];
  return [
    top[0] * a + under[0] * (1 - a),
    top[1] * a + under[1] * (1 - a),
    top[2] * a + under[2] * (1 - a),
    1,
  ];
}

function luminance([r, g, b]: Rgba): number {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function ratio(fg: Rgba, bg: Rgba): number {
  const a = luminance(over(fg, bg));
  const b = luminance(bg);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** A stack of token names or colours, bottom first; each layer is painted over the one below. */
function surface(vars: Vars, ...layers: Array<string | Rgba>): Rgba {
  let out: Rgba = [255, 255, 255, 1];
  for (const l of layers) out = over(typeof l === "string" ? color(`var(${l})`, vars) : l, out);
  return out;
}

const tok = (vars: Vars, name: string) => color(`var(${name})`, vars);
const inkAt = (vars: Vars, pct: number): Rgba => {
  const [r, g, b] = tok(vars, "--ink");
  return [r, g, b, pct / 100];
};
/** Tab bar backdrop: glass over a list blurred to 30% ink on canvas (worst case). */
const glassOverList = (vars: Vars) => surface(vars, "--canvas", inkAt(vars, 30), "--glass");

/** [name, foreground token, background layers (bottom first) or a tab-bar case, min, light, dark] */
type Row = [string, string, string[] | "tab-glass" | "tab-capsule", 4.5 | 3, number, number];

// biome-ignore format: one pair per line reads like a table
const rows: Row[] = [
  ["ink on card", "--ink", ["--card"], 4.5, 17.01, 15.25],
  ["ink on canvas", "--ink", ["--canvas"], 4.5, 15.25, 18.82],
  ["ink on raised", "--ink", ["--raised"], 4.5, 17.01, 12.49],
  ["ink-2 on card", "--ink-2", ["--card"], 4.5, 5.99, 5.94],
  ["ink-2 on canvas", "--ink-2", ["--canvas"], 4.5, 5.37, 7.33],
  ["ink-2 on raised", "--ink-2", ["--raised"], 4.5, 5.99, 4.86],
  ["ink-2 on fill over card", "--ink-2", ["--card", "--fill"], 4.5, 5.11, 4.8],
  ["accent-text on card", "--accent-text", ["--card"], 4.5, 5.8, 6.01],
  ["accent-text on canvas", "--accent-text", ["--canvas"], 4.5, 5.2, 7.42],
  ["accent-text on raised", "--accent-text", ["--raised"], 4.5, 5.8, 4.92],
  ["selected tab label on capsule over glass", "--accent-text", "tab-capsule", 4.5, 4.61, 4.59],
  ["unselected tab label on glass", "--ink-2", "tab-glass", 4.5, 5.25, 5.21],
  ["ink on glass-solid", "--ink", ["--glass-solid"], 4.5, 15.9, 14.73],
  ["on-accent on accent-fill", "--on-accent", ["--accent-fill"], 4.5, 5.8, 4.7],
  ["accent-fill shape vs canvas", "--accent-fill", ["--canvas"], 3, 5.2, 4.47],
  ["accent stroke on card", "--accent", ["--card"], 3, 4.02, 4.66],
  ["accent stroke on canvas", "--accent", ["--canvas"], 3, 3.6, 5.76],
  ["pill on time", "--ok", ["--ok-bg"], 4.5, 4.77, 7.62],
  ["pill late", "--warn", ["--warn-bg"], 4.5, 5.54, 8.8],
  ["pill cancelled", "--bad", ["--bad-bg"], 4.5, 5.3, 5.99],
  ["ok on card", "--ok", ["--card"], 4.5, 5.4, 8.42],
  ["warn on card", "--warn", ["--card"], 4.5, 6.21, 9.54],
  ["bad on card", "--bad", ["--card"], 4.5, 6.25, 6.03],
  ["ok on canvas", "--ok", ["--canvas"], 4.5, 4.84, 10.39],
  ["warn on canvas", "--warn", ["--canvas"], 4.5, 5.57, 11.77],
  ["bad on canvas", "--bad", ["--canvas"], 4.5, 5.6, 7.45],
  ["live dot on canvas", "--live", ["--canvas"], 3, 3.94, 10.39],
  ["route flown on land", "--map-route", ["--map-land"], 3, 3.85, 3.63],
  ["route flown on sea", "--map-route", ["--map-sea"], 3, 3.2, 5.33],
  ["route to fly on land", "--map-route-todo", ["--map-land"], 3, 4.33, 3.23],
  ["route to fly on sea", "--map-route-todo", ["--map-sea"], 3, 3.61, 4.74],
  ["map label strong on halo", "--map-label-strong", ["--map-halo"], 4.5, 16.3, 11.88],
  ["map label on halo", "--map-label", ["--map-halo"], 4.5, 5.74, 4.62],
  ["map label on sea", "--map-label", ["--map-sea"], 4.5, 4.78, 6.79],
  ["stamp EU on card", "--ink-eu", ["--card"], 4.5, 6.74, 7.13],
  ["stamp AP on card", "--ink-ap", ["--card"], 4.5, 5.83, 6.81],
  ["stamp AM on card", "--ink-am", ["--card"], 4.5, 5.44, 8.38],
  ["stamp AFME on card", "--ink-afme", ["--card"], 4.5, 5.35, 7.82],
  ["cover word on cover", "--cover-ink", ["--cover"], 4.5, 11.98, 11.83],
  ["cover hint on cover", "--cover-hint", ["--cover"], 4.5, 5.43, 5.36],
];

interface Pair {
  name: string;
  fg: string;
  bg: (vars: Vars) => Rgba;
  min: 4.5 | 3;
  spec: { light: number; dark: number };
}

const pairs: Pair[] = rows.map(([name, fg, layers, min, l, d]) => ({
  name,
  fg,
  bg:
    layers === "tab-glass"
      ? glassOverList
      : layers === "tab-capsule"
        ? (v) => over(inkAt(v, 5), glassOverList(v))
        : (v) => surface(v, ...layers),
  min,
  spec: { light: l, dark: d },
}));

const measure = (p: Pair, vars: Vars) => ratio(tok(vars, p.fg), p.bg(vars));

describe("tokens.css structure", () => {
  it("repeats the dark block verbatim for data-theme=dark", () => {
    expect(darkExplicit).toEqual(darkMedia);
  });
  it("repeats the dark Increase Contrast overrides for data-theme=dark", () => {
    expect(moreDarkExplicit).toEqual(moreDarkMedia);
  });
  it("only overrides tokens the light block defines", () => {
    for (const name of Object.keys({ ...darkMedia, ...moreLight, ...moreDarkMedia })) {
      if (name === "color-scheme") continue;
      expect(light, name).toHaveProperty([name]);
    }
  });
  it("uses no monospace or serif stack", () => {
    expect(light["--font-ui"]).not.toMatch(/mono|(?<!sans-)serif|Georgia|New York/i);
  });
});

describe.each([
  ["light", "light"],
  ["dark", "dark"],
] as const)("contrast (%s)", (theme, key) => {
  it.each(pairs.map((p) => [p.name, p] as const))("%s", (_name, p) => {
    const r = measure(p, themes[theme]);
    expect(r).toBeGreaterThanOrEqual(p.min);
    expect(
      Math.abs(r - p.spec[key]),
      `measured ${r.toFixed(2)}, the table says ${p.spec[key]}`,
    ).toBeLessThanOrEqual(0.05);
  });
});

describe.each(["lightMore", "darkMore"] as const)("Increase Contrast (%s)", (theme) => {
  it("keeps every pair above its threshold", () => {
    for (const p of pairs) expect(measure(p, themes[theme]), p.name).toBeGreaterThanOrEqual(p.min);
  });
  it("raises secondary text over the default", () => {
    const base = theme === "lightMore" ? themes.light : themes.dark;
    const ink2 = pairs.find((p) => p.name === "ink-2 on raised") as Pair;
    expect(measure(ink2, themes[theme])).toBeGreaterThan(measure(ink2, base));
  });
});

describe("--ink-3 is decorative only", () => {
  it("stays under 4.5:1 on card, so it must never carry text", () => {
    expect(ratio(tok(light, "--ink-3"), surface(light, "--card"))).toBeLessThan(4.5);
  });
});
