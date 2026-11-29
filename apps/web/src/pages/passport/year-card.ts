import {
  type AirportLookup,
  computePassport,
  type PassportData,
  type PassportFlight,
} from "@jetward/core";
import type { MapAirport, MapRoute } from "../../map/route-map-types.ts";
import type { StampRegion } from "../../ui/stamp.ts";
import type { YearModel } from "./model.ts";
import {
  buildRouteMap,
  type LabelOptions,
  type LandPaths,
  landCopies,
  type RouteMapGeometry,
} from "./route-map.ts";

/*
 * A year to share: one 1080 × 1350 image (4:5, what messaging apps show
 * whole) of a Passport year: the year, its numbers, the year's route map and the stamps first
 * earned in it. Drawn on a canvas on the device, then handed to the share sheet (or saved).
 *
 * It is a printed object, so it does not follow the app's theme: it always uses the booklet's
 * cover colours, the dark map and the light stamp inks, which read on any chat background.
 */

const CARD_W = 1080;
const CARD_H = 1350;
const PAD = 72;
const MAP = { x: PAD, y: 452, w: CARD_W - 2 * PAD, h: 560, r: 28 };
/**
 * The map's geometry (padding, dot sizes, label boxes) is laid out for on-screen pixels; the card
 * draws it this many times bigger. So it is laid out in a box 1/K the size and scaled up, and
 * the padding and label room scale with it.
 */
export const MAP_SCALE = 2.2;
/** Label room for the card's 24 px bold-ish type (≈ 10.9 logical px): a little roomier than the screen's. */
const CARD_LABELS: LabelOptions = { charW: 8.4, capH: 9, gap: 5, inset: 6, max: 14 };

/** The year's route map laid out for the card, in logical px (multiply by MAP_SCALE to draw). */
export function cardMapGeometry(
  routes: readonly MapRoute[],
  airports: readonly MapAirport[],
  home: string | null,
): RouteMapGeometry {
  return buildRouteMap(routes, airports, home, MAP.w / MAP_SCALE, MAP.h / MAP_SCALE, {
    fit: { padX: 34, padY: 30, minSpanDeg: 30 },
    labels: CARD_LABELS,
  });
}

const C = {
  bg: "#2b2b2e",
  edge: "rgba(255,255,255,0.08)",
  ink: "#ececf0",
  hint: "#a0a0a6",
  sea: "#1d1e21",
  land: "#3a3b40",
  coast: "rgba(255,255,255,0.10)",
  route: "#0a84ff",
  apt: "#ececf0",
  home: "#0a84ff",
};
const INK: Record<StampRegion, string> = {
  eu: "#8fa8dc",
  ap: "#e08f7e",
  am: "#7cc4ab",
  afme: "#d2aa5f",
  other: "#a0a0a6",
};

/** The year the share row offers first: last year during January, else the latest year. */
export function defaultShareYear(years: readonly number[], now: Date): number | null {
  if (years.length === 0) return null;
  const latest = Math.max(...years);
  const last = now.getFullYear() - 1;
  return now.getMonth() === 0 && years.includes(last) ? last : latest;
}

/** The routes flown in `year` (by departure date), for the year's map. */
export function yearData(
  flights: readonly PassportFlight[],
  year: number,
  lookup: AirportLookup,
  now: number,
  homeAirport: string | null,
): PassportData {
  const inYear = flights.filter((f) => f.depDate.startsWith(`${year}-`));
  return computePassport(inYear, lookup, now, { homeAirport });
}

export interface YearCardInput {
  year: YearModel;
  name: string;
  /** That year's passport (routes, airports) and the lifetime home airport. */
  data: PassportData;
  home: string | null;
  airports: MapAirport[];
  land: LandPaths | null;
  font: string;
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Draws the card onto a CARD_W × CARD_H canvas context. */
function drawYearCard(ctx: CanvasRenderingContext2D, i: YearCardInput) {
  const f = (weight: number, px: number) => `${weight} ${px}px ${i.font}`;
  ctx.save();
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, CARD_W, CARD_H);
  ctx.strokeStyle = C.edge;
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, CARD_W - 2, CARD_H - 2);

  // Head: the booklet's own line, then the year.
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = C.hint;
  ctx.font = f(600, 26);
  ctx.textAlign = "left";
  ctx.fillText("PASSPORT", PAD, PAD + 26);
  ctx.textAlign = "right";
  ctx.fillText(i.name.toUpperCase(), CARD_W - PAD, PAD + 26);

  ctx.textAlign = "left";
  ctx.fillStyle = C.ink;
  ctx.font = f(700, 220);
  ctx.fillText(String(i.year.year), PAD - 8, PAD + 26 + 230);
  ctx.fillStyle = C.hint;
  ctx.font = f(500, 38);
  ctx.fillText(i.year.sub, PAD, PAD + 26 + 230 + 66);

  // The year's map, in a rounded window.
  ctx.save();
  roundRect(ctx, MAP.x, MAP.y, MAP.w, MAP.h, MAP.r);
  ctx.clip();
  ctx.fillStyle = C.sea;
  ctx.fillRect(MAP.x, MAP.y, MAP.w, MAP.h);
  const K = MAP_SCALE;
  const geo = cardMapGeometry(i.data.routes, i.airports, i.home);
  if (i.land) {
    const fill = new Path2D(i.land.fill);
    const coast = new Path2D(i.land.coast);
    for (const dx of landCopies(geo.view, geo.w)) {
      const s = geo.view.s * K;
      ctx.setTransform(
        s,
        0,
        0,
        s,
        MAP.x + K * (geo.view.tx + geo.view.s * dx),
        MAP.y + K * geo.view.ty,
      );
      ctx.fillStyle = C.land;
      ctx.fill(fill);
      ctx.strokeStyle = C.coast;
      ctx.lineWidth = 1.5 / s;
      ctx.stroke(coast);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }
  ctx.translate(MAP.x, MAP.y);
  ctx.scale(K, K);
  ctx.strokeStyle = C.route;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const a of geo.arcs) {
    ctx.globalAlpha = a.flown ? 0.85 : 1;
    ctx.lineWidth = a.widthPx;
    ctx.stroke(new Path2D(a.d));
  }
  ctx.globalAlpha = 1;
  for (const d of geo.dots) {
    ctx.beginPath();
    ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
    ctx.fillStyle = d.home ? C.home : C.apt;
    ctx.fill();
    if (d.home) {
      ctx.lineWidth = 4 / K;
      ctx.strokeStyle = C.sea;
      ctx.stroke();
    }
  }
  ctx.font = f(600, 24 / K);
  ctx.fillStyle = C.ink;
  for (const l of geo.labels) {
    ctx.textAlign = l.anchor === "start" ? "left" : l.anchor === "end" ? "right" : "center";
    ctx.fillText(l.iata, l.x, l.y);
  }
  ctx.restore();

  // New stamps: up to eight, as rings in their region's ink.
  const top = MAP.y + MAP.h + 64;
  ctx.textAlign = "left";
  ctx.fillStyle = C.hint;
  ctx.font = f(600, 26);
  ctx.fillText(i.year.stamps.length ? "NEW STAMPS" : "NO NEW COUNTRIES THIS YEAR", PAD, top);
  const shown = i.year.stamps.slice(0, 8);
  const slot = (CARD_W - 2 * PAD) / 8;
  shown.forEach((s, k) => {
    const cx = PAD + slot * k + slot / 2;
    const cy = top + 96;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate((s.tilt * Math.PI) / 180);
    ctx.strokeStyle = INK[s.region];
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(0, 0, 44, 0, Math.PI * 2);
    ctx.stroke();
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(0, 0, 36, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = INK[s.region];
    ctx.textAlign = "center";
    ctx.font = f(700, 30);
    ctx.fillText(s.country, 0, 10);
    ctx.restore();
  });
  if (i.year.stamps.length > shown.length) {
    ctx.fillStyle = C.hint;
    ctx.font = f(500, 26);
    ctx.textAlign = "right";
    ctx.fillText(`+${i.year.stamps.length - shown.length} more`, CARD_W - PAD, top);
  }

  ctx.fillStyle = C.hint;
  ctx.font = f(500, 24);
  ctx.textAlign = "left";
  ctx.fillText("Jetward", PAD, CARD_H - PAD + 8);
  ctx.restore();
}

/** Renders the card and hands it to the share sheet, else downloads it. */
export async function shareYearCard(i: YearCardInput): Promise<"shared" | "saved" | "cancelled"> {
  const canvas = document.createElement("canvas");
  canvas.width = CARD_W;
  canvas.height = CARD_H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no canvas");
  drawYearCard(ctx, i);
  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/png"));
  if (!blob) throw new Error("no image");
  const name = `passport-${i.year.year}.png`;
  const file = new File([blob], name, { type: "image/png" });
  if (typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: `Passport ${i.year.year}` });
      return "shared";
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return "cancelled";
      throw e;
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return "saved";
}
