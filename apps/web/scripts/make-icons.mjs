// Writes the PWA icons into apps/web/public/ as PNGs, with no dependencies beyond Node.
// Run from the repo root: node apps/web/scripts/make-icons.mjs [--out DIR]
// Original artwork made for this project, MIT. The picture is the Jetward "route fan": five routes
// leaving one airport, light strokes on a graphite tile (the same mark as the passport cover and
// IconMark in src/ui/icons.tsx; master SVG in docs/images/jetward-icon.svg). Strokes and dots are
// anti-aliased by 4x4 supersampling; each route is a quadratic Bezier, flattened into short segments.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32, deflateSync } from "node:zlib";

const outIndex = process.argv.indexOf("--out");
const out =
  outIndex > 0 && process.argv[outIndex + 1]
    ? resolve(process.argv[outIndex + 1])
    : join(dirname(fileURLToPath(import.meta.url)), "..", "public");
mkdirSync(out, { recursive: true });

const BG = [0x2c, 0x2c, 0x2e];
const FG = [0xf2, 0xf2, 0xf7];

// The mark on a 100-unit grid: the hub, then each route as [control x, y, end x, y].
const HUB = [20.6, 80.0];
const ROUTES = [
  [47.71, 70.13, 76.28, 74.15],
  [46.77, 59.55, 79.48, 53.79],
  [40.45, 50.57, 71.79, 33.91],
  [30.44, 45.68, 55.24, 20.0],
  [19.58, 50.75, 32.41, 24.45],
];
const STROKE_HALF = 1.1;
const DOT_R = 2.6;
const HUB_R = 4.6;

/** Each route flattened into straight segments [x1, y1, x2, y2]. */
const SEGMENTS = ROUTES.flatMap(([cx, cy, ex, ey]) => {
  const steps = 48;
  const at = (t) => [
    (1 - t) ** 2 * HUB[0] + 2 * (1 - t) * t * cx + t * t * ex,
    (1 - t) ** 2 * HUB[1] + 2 * (1 - t) * t * cy + t * t * ey,
  ];
  return Array.from({ length: steps }, (_, i) => [...at(i / steps), ...at((i + 1) / steps)]);
});
const DOTS = [...ROUTES.map(([, , ex, ey]) => [ex, ey, DOT_R]), [...HUB, HUB_R]];

function distToSegment(px, py, [x1, y1, x2, y2]) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function inMark(gx, gy) {
  if (DOTS.some(([x, y, r]) => Math.hypot(gx - x, gy - y) <= r)) return true;
  return SEGMENTS.some((s) => distToSegment(gx, gy, s) <= STROKE_HALF);
}

/** `scale` shrinks the mark about the centre; maskable icons keep it inside the safe zone. */
function render(size, scale) {
  const unit = size / 100;
  const px = new Uint8Array(size * size * 3);
  const SS = 4;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let hit = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const gx = ((x + (sx + 0.5) / SS) / unit - 50) / scale + 50;
          const gy = ((y + (sy + 0.5) / SS) / unit - 50) / scale + 50;
          if (inMark(gx, gy)) hit++;
        }
      }
      const a = hit / (SS * SS);
      for (let c = 0; c < 3; c++)
        px[(y * size + x) * 3 + c] = Math.round(BG[c] + (FG[c] - BG[c]) * a);
    }
  }
  return px;
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function png(size, rgb) {
  const raw = Buffer.alloc((size * 3 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0; // filter: none
    Buffer.from(rgb.buffer, y * size * 3, size * 3).copy(raw, y * (size * 3 + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// The maskable icon draws the mark at 78 % so it stays inside the safe circle.
const files = [
  ["apple-touch-icon.png", 180, 1],
  ["icon-192.png", 192, 1],
  ["icon-512.png", 512, 1],
  ["icon-maskable-512.png", 512, 0.78],
];
for (const [name, size, scale] of files) {
  writeFileSync(join(out, name), png(size, render(size, scale)));
  console.log("wrote", name);
}
