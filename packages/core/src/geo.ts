import { CONFIG } from "./config.ts";
import type { LatLon } from "./types.ts";

/** Mean Earth radius (km), IUGG. */
export const EARTH_RADIUS_KM = 6371.0088;

/** Knots to kilometres per second. */
export const KT_TO_KMS = 1.852 / 3600;

const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;
const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

/** Great-circle distance in km (haversine). */
export function distanceKm(a: LatLon, b: LatLon): number {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Initial bearing from a to b, degrees clockwise from north, [0, 360). */
export function bearingDeg(a: LatLon, b: LatLon): number {
  const φ1 = rad(a.lat);
  const φ2 = rad(b.lat);
  const Δλ = rad(b.lon - a.lon);
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  return (deg(Math.atan2(y, x)) + 360) % 360;
}

/** Point at fraction f (0..1) along the great circle from a to b. */
export function interpolate(a: LatLon, b: LatLon, f: number): LatLon {
  const δ = distanceKm(a, b) / EARTH_RADIUS_KM;
  if (δ === 0) return { lat: a.lat, lon: a.lon };
  const φ1 = rad(a.lat);
  const λ1 = rad(a.lon);
  const φ2 = rad(b.lat);
  const λ2 = rad(b.lon);
  const A = Math.sin((1 - f) * δ) / Math.sin(δ);
  const B = Math.sin(f * δ) / Math.sin(δ);
  const x = A * Math.cos(φ1) * Math.cos(λ1) + B * Math.cos(φ2) * Math.cos(λ2);
  const y = A * Math.cos(φ1) * Math.sin(λ1) + B * Math.cos(φ2) * Math.sin(λ2);
  const z = A * Math.sin(φ1) + B * Math.sin(φ2);
  return {
    lat: round6(deg(Math.atan2(z, Math.sqrt(x * x + y * y)))),
    lon: round6(deg(Math.atan2(y, x))),
  };
}

/** Point reached from `a` after `km` along initial bearing `bearing` (degrees). */
export function destinationPoint(a: LatLon, bearing: number, km: number): LatLon {
  const δ = km / EARTH_RADIUS_KM;
  const θ = rad(bearing);
  const φ1 = rad(a.lat);
  const λ1 = rad(a.lon);
  const φ2 = Math.asin(Math.sin(φ1) * Math.cos(δ) + Math.cos(φ1) * Math.sin(δ) * Math.cos(θ));
  const λ2 =
    λ1 +
    Math.atan2(Math.sin(θ) * Math.sin(δ) * Math.cos(φ1), Math.cos(δ) - Math.sin(φ1) * Math.sin(φ2));
  return { lat: round6(deg(φ2)), lon: round6(((deg(λ2) + 540) % 360) - 180) };
}

/**
 * Great-circle route as [lon, lat] pairs for map drawing, one point per ~100 km.
 * Longitudes are unwrapped (may leave [-180, 180]) so the line stays continuous across the
 * antimeridian, which MapLibre draws correctly.
 */
export function greatCirclePath(a: LatLon, b: LatLon): [number, number][] {
  const n = Math.max(2, Math.ceil(distanceKm(a, b) / CONFIG.map.routeStepKm) + 1);
  const out: [number, number][] = [];
  let prevLon: number | null = null;
  for (let i = 0; i < n; i++) {
    const p = interpolate(a, b, i / (n - 1));
    let lon = p.lon;
    if (prevLon != null) {
      while (lon - prevLon > 180) lon -= 360;
      while (lon - prevLon < -180) lon += 360;
    }
    out.push([round6(lon), p.lat]);
    prevLon = lon;
  }
  return out;
}
