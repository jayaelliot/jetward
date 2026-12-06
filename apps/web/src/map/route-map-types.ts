/* The Passport route map's plain data types (moved from pages/passport/route-map.ts, FMAP-29). */

export interface LatLon {
  lat: number;
  lon: number;
}

export interface MapRoute {
  a: string;
  b: string;
  aLatLon: LatLon | null;
  bLatLon: LatLon | null;
  count: number;
  widthPx: number;
  touchesHome: boolean;
  /** Recorded paths flown on the route ([lon, lat]); drawn instead of the ideal arc (idea H). */
  paths?: readonly (readonly [number, number])[][];
}

export interface MapAirport {
  iata: string;
  lat: number;
  lon: number;
  /** Stays there; busier airports win label space. */
  weight: number;
}
