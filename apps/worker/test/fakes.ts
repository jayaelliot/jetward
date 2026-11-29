import type { FlightState } from "@jetward/core";
import type { AdsbAircraft, AdsbResult } from "../src/adsb/adsblol.ts";
import type { FlightProvider, ProviderFlight, ProviderResult } from "../src/provider/types.ts";
import type { TraceOpts, TraceResult } from "../src/track/trace.ts";

export const T0 = 1796304000; // 2026-12-03 13:20Z = 14:20 Amsterdam (in the future for the API clock)

export function klState(over: Partial<FlightState> = {}): FlightState {
  return {
    status: "scheduled",
    times: {
      gateDep: { scheduled: T0 },
      rwyDep: { scheduled: T0 + 900 },
      rwyArr: { scheduled: T0 + 4500 },
      gateArr: { scheduled: T0 + 5100 },
    },
    depTerminal: null,
    depGate: null,
    arrTerminal: null,
    arrGate: null,
    arrBelt: null,
    aircraftType: "E190",
    tail: "PH-EZA",
    ...over,
  };
}

export function klFlight(state: FlightState): ProviderFlight {
  return {
    operatingCarrier: "KL",
    flightNumber: "1521",
    airlineIcao: "KLM",
    callsign: "KLM1521",
    marketedAs: null,
    depDate: "2026-12-03",
    origin: {
      iata: "AMS",
      icao: "EHAM",
      name: "Schiphol",
      tz: "Europe/Amsterdam",
      lat: 52.3086,
      lon: 4.7639,
    },
    dest: {
      iata: "LHR",
      icao: "EGLL",
      name: "Heathrow",
      tz: "Europe/London",
      lat: 51.47,
      lon: -0.4543,
    },
    state,
    divertedTo: null,
    distanceKm: 370,
  };
}

/** A provider whose answer the test changes between ticks. Counts calls. */
export class FakeProvider implements FlightProvider {
  readonly name = "fake";
  readonly unitCost = { lookup: 2, byRegistration: 2 };
  calls: string[] = [];
  /** External requests the real provider would have made (lookup 1, registration 1 per UTC date). */
  requests = 0;
  state = klState();
  legs: () => ProviderFlight[] = () => [klFlight(this.state)];
  inbound: ProviderFlight[] = [];
  async lookup(
    carrier: string,
    number: string,
    date: string,
  ): Promise<ProviderResult<ProviderFlight[]>> {
    this.calls.push(`lookup ${carrier}${number} ${date}`);
    this.requests++;
    return {
      ok: true,
      data: this.legs(),
      status: 200,
      units: 2,
      ms: 1,
      endpoint: "/fake",
      raw: "{}",
    };
  }
  /** Like AeroDataBox: one request per UTC date of the window. */
  byRegistrationRequests(fromUtc: number, toUtc: number) {
    return Math.floor(toUtc / 86400) - Math.floor(fromUtc / 86400) + 1;
  }
  async byRegistration(
    reg: string,
    fromUtc = 0,
    toUtc = 0,
  ): Promise<ProviderResult<ProviderFlight[]>> {
    this.calls.push(`reg ${reg}`);
    this.requests += this.byRegistrationRequests(fromUtc, toUtc);
    return {
      ok: true,
      data: this.inbound,
      status: 200,
      units: 2,
      ms: 1,
      endpoint: "/fake/reg",
      raw: "{}",
    };
  }
}

export function ac(over: Partial<AdsbAircraft>): AdsbAircraft {
  return {
    hex: "484506",
    registration: "PH-EZA",
    callsign: "KLM1521",
    lat: 52.3,
    lon: 4.76,
    altFt: null,
    onGround: true,
    gsKt: 0,
    trackDeg: 240,
    rateFpm: 0,
    seenPos: 1,
    mach: null,
    navAltFt: null,
    squawk: null,
    emergency: null,
    ...over,
  };
}

export class FakeAdsb {
  calls = 0;
  next: AdsbResult = { ok: true, status: 200, ms: 1, aircraft: [], endpoint: "/x", raw: "" };
  fn = async () => {
    this.calls++;
    return this.next;
  };
  see(...aircraft: AdsbAircraft[]) {
    this.next = { ok: true, status: 200, ms: 1, aircraft, endpoint: "/x", raw: "" };
  }
}

/** The adsb.lol full-trace fetch, swapped in through `TickDeps.trace`. Counts calls. */
export class FakeTrace {
  calls: { hex: string; apiKey: string | undefined }[] = [];
  /** 404 by default: no trace recorded. */
  next: TraceResult = { ok: true, status: 404, ms: 1, body: null };
  fn = async (hex: string, opts: TraceOpts): Promise<TraceResult> => {
    this.calls.push({ hex, apiKey: opts.apiKey });
    return this.next;
  };
}
