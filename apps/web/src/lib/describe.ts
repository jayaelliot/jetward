import { type FlightView, flightPhase, isFinished, type PhaseResult } from "@jetward/core";

export function phaseOf(f: FlightView, now: number): PhaseResult {
  return flightPhase(
    {
      status: f.state.status,
      times: f.state.times,
      originTz: f.origin.tz,
      ...(f.landingEstimated ? { landingEstimated: true } : {}),
    },
    now,
  );
}

/** Past = over for good. A cancelled flight in the future still counts as upcoming. */
export function isPast(f: FlightView, now: number): boolean {
  const p = phaseOf(f, now);
  if (p.phase === "cancelled" || p.phase === "diverted") {
    const dep = f.state.times.gateDep;
    const t = dep.scheduled ?? dep.firstSeen ?? 0;
    return t < now - 3 * 3600;
  }
  return isFinished(p.phase);
}
