import { emptyTimes, type FlightView } from "@jetward/core";

/** AMS -> LHR on 2026-11-10, scheduled gate departure 10:00 UTC, gate arrival 11:15 UTC. */
export const DEP = Date.parse("2026-11-10T10:00:00Z") / 1000;
export const ARR = Date.parse("2026-11-10T11:15:00Z") / 1000;

export function flight(over: Partial<FlightView> = {}): FlightView {
  const times = emptyTimes();
  times.gateDep = { firstSeen: DEP, scheduled: DEP };
  times.rwyDep = { scheduled: DEP + 600 };
  times.rwyArr = { scheduled: ARR - 300 };
  times.gateArr = { firstSeen: ARR, scheduled: ARR };
  return {
    id: "f1",
    etag: "1.1",
    label: "KL 1001",
    marketing: null,
    carrier: "KL",
    number: "1001",
    depDate: "2026-11-10",
    origin: { iata: "AMS", tz: "Europe/Amsterdam", lat: 52.3, lon: 4.76 },
    dest: { iata: "LHR", tz: "Europe/London", lat: 51.47, lon: -0.45 },
    state: {
      status: "scheduled",
      times,
      depTerminal: null,
      depGate: null,
      arrTerminal: null,
      arrGate: null,
      arrBelt: null,
      aircraftType: null,
      tail: null,
    },
    divertedTo: null,
    distanceKm: 370,
    inbound: null,
    adsb: null,
    lastCheckedAt: null,
    checkNowAt: null,
    manual: false,
    role: "traveller",
    booking: { seat: null, cabin: null, reason: null, notes: null, pnr: null },
    fieldTimes: {},
    createdAt: 0,
    ...over,
  };
}
