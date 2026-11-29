/**
 * Every tunable threshold of the shared flight logic, in one place. Seconds unless named.
 * Values marked "spec" follow common flight-tracker behaviour (described in our own words);
 * values marked "ours" are Jetward decisions.
 */
export const CONFIG = {
  phase: {
    /** spec: an arrival counts as "a while ago" after this. */
    arrivedLongAgo: 3600,
    /** spec: "landing" within this long of the best landing time. */
    landingWindow: 20 * 60,
    /** spec: "just took off" under this. */
    tookOffJustNow: 3 * 60,
    /** spec: "took off n min ago" under this. */
    tookOffMinutesAgo: 10 * 60,
    /** spec: "soon" within this of the gate departure. */
    soonWindow: 24 * 3600,
    /** ours: with no actual takeoff, assume airborne this long after the best takeoff time. */
    inferAirborneAfter: 30 * 60,
    /** ours: with no actual landing, assume arrived this long after the best arrival time. */
    inferArrivedAfter: 60 * 60,
    /** ours: an actual takeoff but no landing time of any kind: assume arrived after this. */
    inferArrivedNoLandingAfter: 24 * 60 * 60,
  },
  countdown: {
    /** spec: "shortly" for up to this long past the target, then "overdue". */
    shortly: 3 * 60,
    /** spec: boarding items are hidden this long after the event. */
    boardingHideAfter: 3 * 3600,
  },
  map: {
    /** spec: dead reckoning from a fix up to this old. */
    deadReckonMaxAge: 6 * 60,
    /** spec (coarse track): great circle from the fix up to this old, then schedule. */
    greatCircleMaxAge: 12 * 60,
    /** spec: a fix on the ground older than this is ignored. */
    groundFixMaxAge: 30,
    /** ours: a fix younger than this is drawn as-is. */
    drawAsIsMaxAge: 10,
    /** ours: one route point per this many km (spec densifies legs over 100 km). */
    routeStepKm: 100,
  },
  /**
   * ours: the flown path recorded while airborne, and the arrival
   * estimate from ADS-B that the "lands in about 1 h" alert and the landing checks use.
   */
  track: {
    /** ADS-B sample interval while cruising... */
    cruiseEvery: 5 * 60,
    /** ...and when the plane is this close to landing (by the estimate below, else schedule). */
    approachEvery: 2 * 60,
    approachWithin: 30 * 60,
    /** A fix younger than this gives an arrival estimate; older, the schedule is used. */
    estimateFixMaxAge: 10 * 60,
    /** No estimate below this ground speed (taxiing, a bad report). */
    estimateMinGsKt: 120,
    /**
     * Added to remaining distance ÷ ground speed for the descent and approach. Scaled down
     * linearly inside `approachKm` (a plane 20 km out is minutes away, not 8 more).
     */
    approachAllowance: 8 * 60,
    approachKm: 150,
    /** Stored points per flight; past this the track is thinned to `thinTo`. */
    maxPoints: 600,
    thinTo: 480,
    /** OpenSky points fill a gap in our own samples longer than this. */
    gapFill: 7 * 60,
    /** The plane is drawn filled (at its fix) while the fix is this fresh, hollow after. */
    filledMaxAge: 10 * 60,
    /** @deprecated Use `filledMaxAge`; retained for the out-of-scope web consumer. */
    freshFix: 10 * 60,
    /**
     * ours: on the map a hop between two fixes further apart than this in time, or
     * from an airport to a fix further than `drawGapKm` from it, was not seen: it is drawn as a
     * dashed "gap", not as solid.
     */
    drawGapSec: 20 * 60,
    drawGapKm: 80,
  },
  connection: {
    /** Pair flights within this gap at the same airport... */
    sameAirportWindow: 12 * 3600,
    /** ...or this gap if the airport changes. */
    changeAirportWindow: 24 * 3600,
    risky: 45 * 60,
    tight: 75 * 60,
    /** Not read: "normal" now runs from `tight` to `long` (a separate "relaxed" bucket is merged in). */
    normal: 180 * 60,
    long: 8 * 3600,
  },
  stats: {
    longHaulKm: 3940,
    fallbackSpeedMph: 450,
    airportVisitGap: 8 * 3600,
  },
  /** Passport stats. */
  passport: {
    /** spec: km ÷ this = "times around the Earth" (equatorial circumference). */
    earthCircumferenceKm: 40075,
    /** spec: km ÷ this = "times to the Moon" (mean distance). */
    moonDistanceKm: 384400,
    /** ours: a gate-to-gate or runway-to-runway span at or above this is bad data; fall back to distance. */
    maxPlausibleBlockSeconds: 30 * 3600,
    /**
     * ours: with a known distance, a span faster than this average speed (km/h)
     * or longer than `maxPlausibleSlowFactor` x the distance-based estimate + `maxPlausibleSlowExtraSec`
     * is a data slip (wrong time zone, swapped times): fall to the next span, then the estimate.
     * Looser than the importer's warning (1,100 km/h; distance / 300 km/h + 2 h): reject only the impossible.
     */
    maxPlausibleSpeedKmh: 1300,
    maxPlausibleSlowFactor: 3,
    maxPlausibleSlowExtraSec: 2 * 3600,
    /** ours: how many rows "Top routes" and "Top airports" carry. */
    topRoutes: 6,
    topAirports: 5,
    /** ours: points per recorded path on the Passport route map. */
    routePathPoints: 40,
    /** ours: departure delay below this is on time. */
    onTimeMaxDelaySec: 15 * 60,
    /** ours: red-eye departure window is 21:00 inclusive to 05:00 exclusive, block time at least this. */
    redEyeStartHour: 21,
    redEyeEndHour: 5,
    redEyeMinBlockSec: 4 * 3600,
    /** Route-map arc width in px, least to most frequent route. */
    arcWidthMinPx: 1.3,
    arcWidthMaxPx: 3,
  },
  /**
   * ours: the live position of the open flight, polled through the
   * Worker so every viewer of one aircraft shares one adsb.lol lookup.
   */
  adsb: {
    /**
     * Adsb.lol's /v2/ lookups are metered (1,000 requests a day with our free key from
     * the request form). The Worker refuses an upstream call once the adsb, trace and live calls
     * of the last 24 h reach this. It assumes that key; raise it for a feeder key (higher quota).
     */
    liveDailyCap: 700,
    /** The open flight asks for a position this often (and the Worker caches 5 s). */
    liveEveryMs: 15_000,
    /** After this long without any input in the document the live loop pauses (idle). */
    liveIdleMs: 10 * 60_000,
  },
  alerts: {
    /** Delay or schedule change of 5 min or more vs the last notified value. */
    timeChange: 5 * 60,
    /** At most this many pushes per flight per recipient per day. */
    maxPushesPerFlightPerDay: 6,
    /** Time-to-live of the alert log and push messages. */
    ttlStatus: 2 * 3600,
    ttlLanded: 12 * 3600,
    /** Arrival group: "1 h before arrival". */
    beforeArrival: 3600,
    /** ours: minimum turnaround assumed for the inbound aircraft. */
    inboundTurnaround: 35 * 60,
    /** ours: re-alert an inbound delay only when it grows by this much. */
    inboundStep: 15 * 60,
  },
} as const;

export type Config = typeof CONFIG;
