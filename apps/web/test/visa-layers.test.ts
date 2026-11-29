import { readFileSync } from "node:fs";
import { ENTRY_KINDS, type EntryKind } from "@jetward/core";
import { describe, expect, it } from "vitest";
import {
  quietOps,
  recolourBasemap,
  type StyleLayerLike,
  type StyleLike,
} from "../src/map/basemap-style.ts";
import {
  clampVisaLat,
  clampVisaZoom,
  colourMatch,
  DOT_RADIUS,
  DOT_TAP_PX,
  homeFilter,
  homeIds,
  kindColour,
  pickVisaTap,
  tierOf,
  VISA,
  VISA_CENTER,
  VISA_LAYER_IDS,
  VISA_MAX_ZOOM,
  type VisaPalette,
  visaBasemapOps,
  visaConstrain,
  visaLayerSpecs,
  visaMinZoom,
  visaPaintOps,
  visaSources,
  visaVisibility,
} from "../src/map/visa-layers.ts";
import { VISA_DOTS } from "../src/ref/visa-dots.ts";
import tokens from "../src/styles/tokens.css?raw";
import fixture from "./fixtures/positron-trimmed.json";

/** The dark values of the entry-colour log line. */
const P: VisaPalette = {
  sea: "#0b0d10",
  land: "#1b1e23",
  halo: "#1b1e23",
  accent: "#0a84ff",
  free: "#5cc4ba",
  home: "#9ee6de",
  easy: "#2e7c75",
  req: "#3a414b",
  none: "#6e3f38",
  reqFocus: "#8a93a0",
  noneFocus: "#c0705e",
};

const kinds: Record<string, EntryKind> = {
  FR: "home",
  JP: "home",
  DE: "free",
  CA: "eta",
  TH: "voa",
  IN: "evisa",
  CN: "required",
  KP: "none",
  GL: "nodata",
};

describe("the four tiers", () => {
  it("maps the seven kinds onto free, easy, required and none; no data has no tier", () => {
    expect(ENTRY_KINDS.map((k) => [k, tierOf(k)])).toEqual([
      ["home", "free"],
      ["free", "free"],
      ["eta", "free"],
      ["voa", "easy"],
      ["evisa", "easy"],
      ["required", "req"],
      ["none", "none"],
      ["nodata", null],
    ]);
  });
});

describe("the colour match", () => {
  it("has one branch per colour and falls back to land", () => {
    const m = colourMatch(kinds, "all", P) as unknown[];
    expect(m).toEqual([
      "match",
      ["get", "id"],
      ["CA", "DE", "FR", "JP"],
      P.free,
      ["CN"],
      P.req,
      ["IN", "TH"],
      P.easy,
      ["KP"],
      P.none,
      P.land,
    ]);
  });

  it("never emits an empty label list (MapLibre rejects it): tiers nobody has are skipped", () => {
    const m = colourMatch({ FR: "home", DE: "free" }, "all", P) as unknown[];
    expect(m).toEqual(["match", ["get", "id"], ["DE", "FR"], P.free, P.land]);
    for (let i = 2; i < m.length - 1; i += 2) expect((m[i] as string[]).length).toBeGreaterThan(0);
  });

  it("is plain land, not a branchless match, when nothing is coloured", () => {
    expect(colourMatch({}, "all", P)).toBe(P.land);
    expect(colourMatch({ GL: "nodata" }, "all", P)).toBe(P.land);
    expect(colourMatch({ DE: "free" }, "required", P)).toBe(P.land);
  });
});

describe("the chip filter", () => {
  it("shows the tier colours with All on, home in the free colour", () => {
    expect(kindColour("home", "all", P)).toBe(P.free);
    expect(kindColour("eta", "all", P)).toBe(P.free);
    expect(kindColour("evisa", "all", P)).toBe(P.easy);
    expect(kindColour("required", "all", P)).toBe(P.req);
    expect(kindColour("none", "all", P)).toBe(P.none);
    expect(kindColour("nodata", "all", P)).toBe(P.land);
  });

  it("keeps a chip's countries in their tier colour, except required and none: focus colours", () => {
    expect(kindColour("voa", "voa", P)).toBe(P.easy);
    expect(kindColour("eta", "eta", P)).toBe(P.free);
    expect(kindColour("required", "required", P)).toBe(P.reqFocus);
    expect(kindColour("none", "none", P)).toBe(P.noneFocus);
  });

  it("draws everything outside the chip as plain land (off)", () => {
    expect(kindColour("free", "eta", P)).toBe(P.land);
    expect(kindColour("required", "none", P)).toBe(P.land);
    expect(kindColour("nodata", "required", P)).toBe(P.land);
    const m = colourMatch(kinds, "required", P);
    expect(m).toEqual(["match", ["get", "id"], ["CN"], P.reqFocus, P.land]);
  });

  it("hides the home outline under any chip", () => {
    expect(homeIds(kinds)).toEqual(["FR", "JP"]);
    expect(homeFilter({ kinds, filter: "all" })).toEqual([
      "in",
      ["get", "id"],
      ["literal", ["FR", "JP"]],
    ]);
    expect(visaVisibility(true, "all")[VISA.home]).toBe("visible");
    expect(visaVisibility(true, "free")[VISA.home]).toBe("none");
    expect(visaVisibility(true, "free")[VISA.fill]).toBe("visible");
  });

  it("hides every layer of the mode outside it", () => {
    const off = visaVisibility(false, "all");
    expect(Object.keys(off).sort()).toEqual([...VISA_LAYER_IDS].sort());
    expect(Object.values(off).every((v) => v === "none")).toBe(true);
  });
});

describe("the layers", () => {
  it("add once with the country id promoted, and start hidden", () => {
    const src = visaSources("/map/countries-110m.json");
    expect(src.countries).toEqual({
      type: "geojson",
      data: "/map/countries-110m.json",
      promoteId: "id",
    });
    expect(src.dots.promoteId).toBe("id");
    const specs = visaLayerSpecs(P);
    expect(specs.map((s) => s.id)).toEqual([...VISA_LAYER_IDS]);
    for (const s of specs) {
      expect((s.layout as { visibility: string }).visibility).toBe("none");
      expect(String(s.id).startsWith("lf-")).toBe(true);
    }
  });

  it("sizes the dots from 2.5 px at zoom 0 to 5 px at zoom 5", () => {
    expect(DOT_RADIUS).toEqual([2.5, 5]);
    const dots = visaLayerSpecs(P).find((s) => s.id === VISA.dots) as {
      paint: Record<string, unknown>;
    };
    expect(dots.paint["circle-radius"]).toEqual([
      "interpolate",
      ["linear"],
      ["zoom"],
      0,
      2.5,
      5,
      5,
    ]);
  });

  it("repaints dots and fills from the same expression (the dot id is the country id)", () => {
    const ops = visaPaintOps(P, { kinds, filter: "all" });
    const fill = ops.find(([id, prop]) => id === VISA.fill && prop === "fill-color");
    const dots = ops.find(([id, prop]) => id === VISA.dots && prop === "circle-color");
    expect(fill?.[2]).toEqual(dots?.[2]);
    expect(ops.find(([id]) => id === VISA.border)?.[2]).toBe(P.sea);
    expect(ops.find(([id]) => id === VISA.home)?.[2]).toBe(P.home);
  });
});

describe("the tiny-country dots", () => {
  const file = JSON.parse(readFileSync("public/map/countries-110m.json", "utf8")) as {
    noShape: string[];
    features: { properties: { id: string } }[];
  };

  it("has a point for every id the countries file has no shape for, and only those", () => {
    expect(VISA_DOTS.map((d) => d.id).sort()).toEqual([...file.noShape].sort());
    const shaped = new Set(file.features.map((f) => f.properties.id));
    for (const d of VISA_DOTS) expect(shaped.has(d.id)).toBe(false);
  });

  it("has sane coordinates, once each", () => {
    expect(new Set(VISA_DOTS.map((d) => d.id)).size).toBe(VISA_DOTS.length);
    for (const d of VISA_DOTS) {
      expect(Math.abs(d.lon)).toBeLessThanOrEqual(180);
      expect(Math.abs(d.lat)).toBeLessThanOrEqual(85);
    }
  });

  it("builds one point feature per dot, keyed by id", () => {
    const data = visaSources("x").dots.data;
    expect(data.features.length).toBe(VISA_DOTS.length);
    expect(data.features[0]).toMatchObject({
      properties: { id: VISA_DOTS[0]?.id },
      geometry: { type: "Point", coordinates: [VISA_DOTS[0]?.lon, VISA_DOTS[0]?.lat] },
    });
  });

  it("picks the nearest dot within reach, else the country, else nothing", () => {
    expect(
      pickVisaTap(
        [
          { id: "SG", dist: 6 },
          { id: "MY", dist: 9 },
        ],
        ["MY"],
      ),
    ).toBe("SG");
    expect(
      pickVisaTap(
        [
          { id: "SG", dist: 3 },
          { id: "BN", dist: 5 },
        ],
        [],
      ),
    ).toBe("SG");
    expect(pickVisaTap([{ id: "SG", dist: DOT_TAP_PX + 1 }], ["MY"])).toBe("MY");
    expect(pickVisaTap([], [])).toBeNull();
  });
});

describe("the camera limits", () => {
  it("zooms no further than 5", () => {
    expect(VISA_MAX_ZOOM).toBe(5);
    expect(clampVisaZoom(9, 390, 844)).toBe(5);
  });

  it("never zooms out past the world filling the screen (a little slack over the poles)", () => {
    // a 390 x 844 phone: height decides, 0.1 less than filling it
    expect(visaMinZoom(390, 844)).toBeCloseTo(Math.log2(844 / 512) - 0.1, 6);
    expect(clampVisaZoom(-3, 390, 844)).toBeCloseTo(visaMinZoom(390, 844), 6);
    // a wide desktop window: the width decides, the world is never narrower than the map
    expect(visaMinZoom(1600, 700)).toBeCloseTo(Math.log2(1600 / 512), 6);
    expect(visaMinZoom(0, 0)).toBe(0);
  });

  it("opens around 20 E / 22 N and keeps the centre between the poles", () => {
    expect(VISA_CENTER).toEqual([20, 22]);
    expect(clampVisaLat(95)).toBe(85);
    expect(clampVisaLat(-120)).toBe(-85);
    expect(visaConstrain({ lng: 400, lat: 90 }, 3, 390, 844)).toEqual({
      lng: 400,
      lat: 85,
      zoom: 3,
    });
  });
});

describe("mode switches restore the basemap", () => {
  const online = recolourBasemap(fixture as unknown as StyleLike, {
    sea: P.sea,
    land: P.land,
    line: "#30353d",
    grid: "rgba(0,0,0,0.06)",
    label: "#8e8e93",
    labelStrong: "#f2f2f7",
    halo: P.halo,
    route: "#0a84ff",
    routeTodo: "#7c7d82",
    aptFill: "#1c1c1e",
    aptRing: "#f2f2f7",
  }).layers;
  const ours = { id: "lf-visa-fill", type: "fill", layout: {} } as StyleLayerLike;
  const pal = { sea: P.sea, land: P.land };

  it("hides every visible basemap layer but the background, which becomes the sea", () => {
    const { ops, hidden } = visaBasemapOps([...online, ours], true, [], pal);
    const visible = online.filter(
      (l) => l.type !== "background" && l.layout?.visibility !== "none" && !l.id.startsWith("lf-"),
    );
    expect([...hidden].sort()).toEqual(visible.map((l) => l.id).sort());
    expect(visible.length).toBeGreaterThan(10);
    expect(ops).toContainEqual({ id: "background", paint: "background-color", value: P.sea });
  });

  it("hides the texture layers (landcover, hillshade): the visa map is colours only", () => {
    const texture = [
      { id: "lf-landcover", type: "fill" },
      { id: "lf-hillshade", type: "hillshade" },
    ] as StyleLayerLike[];
    const { hidden } = visaBasemapOps([...online, ...texture, ours], true, [], pal);
    expect(hidden).toContain("lf-landcover");
    expect(hidden).toContain("lf-hillshade");
    expect(hidden).not.toContain("lf-visa-fill");
  });

  it("never touches our own layers or layers the style keeps hidden", () => {
    const { ops } = visaBasemapOps([...online, ours], true, [], pal);
    expect(ops.some((o) => o.id === "lf-visa-fill")).toBe(false);
    for (const l of online.filter((x) => x.layout?.visibility === "none")) {
      expect(ops.some((o) => o.id === l.id)).toBe(false);
    }
  });

  it("gives back exactly what it hid and the land-coloured background", () => {
    const away = visaBasemapOps(online, true, [], pal);
    const back = visaBasemapOps(online, false, away.hidden, pal);
    expect(back.hidden).toEqual([]);
    expect(
      back.ops
        .filter((o) => "layout" in o)
        .map((o) => o.id)
        .sort(),
    ).toEqual([...away.hidden].sort());
    expect(back.ops).toContainEqual({ id: "background", paint: "background-color", value: P.land });
  });

  it("keeps the outline map's ocean as the sea on the way back", () => {
    const outline = [
      { id: "ocean", type: "background" },
      { id: "land", type: "fill" },
      { id: "coast", type: "line" },
    ] as StyleLayerLike[];
    const away = visaBasemapOps(outline, true, [], pal);
    expect(away.hidden).toEqual(["land", "coast"]);
    expect(visaBasemapOps(outline, false, away.hidden, pal).ops).toContainEqual({
      id: "ocean",
      paint: "background-color",
      value: P.sea,
    });
  });

  it("is safe to repeat and composes with the Passport's quiet pass", () => {
    const first = visaBasemapOps(online, true, [], pal);
    // The second call sees the style as the first left it: those layers are hidden now.
    const asLeft = online.map((l) =>
      first.hidden.includes(l.id) ? { ...l, layout: { ...l.layout, visibility: "none" } } : l,
    ) as StyleLayerLike[];
    const again = visaBasemapOps(asLeft, true, first.hidden, pal);
    expect(again.hidden).toEqual(first.hidden);
    // Visa -> back to normal, then the quiet pass sees every symbol layer visible again.
    const back = visaBasemapOps(asLeft, false, again.hidden, pal);
    expect(back.hidden).toEqual([]);
    const quiet = quietOps(online, true, []);
    const symbols = online.filter((l) => l.type === "symbol" && l.layout?.visibility !== "none");
    expect([...quiet.hidden].sort()).toEqual(symbols.map((l) => l.id).sort());
  });
});

describe("the entry tokens", () => {
  const css = tokens.replace(/\/\*[\s\S]*?\*\//g, "");
  const names = ["free", "home", "easy", "req", "none", "req-focus", "none-focus"];
  const values = (hex: string[]) => hex.map((h) => h.toLowerCase());

  it("define the seven values in light and dark, and the old pattern tokens are gone", () => {
    for (const n of names) {
      const all = [...css.matchAll(new RegExp(`--entry-${n}:\\s*(#[0-9a-f]{6})`, "gi"))].map(
        (m) => m[1] as string,
      );
      expect(all.length, n).toBe(3); // light, dark (media), dark (explicit)
    }
    const get = (n: string) =>
      values(
        [...css.matchAll(new RegExp(`--entry-${n}:\\s*(#[0-9a-f]{6})`, "gi"))].map(
          (m) => m[1] as string,
        ),
      );
    expect(get("free")).toEqual(["#0e6f6a", "#5cc4ba", "#5cc4ba"]);
    expect(get("home")).toEqual(["#073f3c", "#9ee6de", "#9ee6de"]);
    expect(get("easy")).toEqual(["#7dbdb6", "#2e7c75", "#2e7c75"]);
    expect(get("req")).toEqual(["#aab1ba", "#3a414b", "#3a414b"]);
    expect(get("none")).toEqual(["#cf9a8f", "#6e3f38", "#6e3f38"]);
    expect(get("req-focus")).toEqual(["#6b7480", "#8a93a0", "#8a93a0"]);
    expect(get("none-focus")).toEqual(["#b5654f", "#c0705e", "#c0705e"]);
    for (const gone of ["eta", "voa", "evisa", "dot", "hatch", "nodata"]) {
      expect(css).not.toContain(`--entry-${gone}:`);
    }
  });
});
