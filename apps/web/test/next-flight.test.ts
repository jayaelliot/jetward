import { describe, expect, it } from "vitest";
import { nextFlight, timeLeft } from "../src/flights/next-flight.ts";
import { DEP, flight } from "./fixture.ts";

describe("timeLeft", () => {
  it("shows minutes under an hour and whole hours from there, rounded down", () => {
    expect(timeLeft(20)).toBe("1 min");
    expect(timeLeft(45 * 60)).toBe("45 min");
    expect(timeLeft(60 * 60)).toBe("1 hour");
    expect(timeLeft(10 * 3600 + 59 * 60)).toBe("10 hours");
    expect(timeLeft(24 * 3600)).toBe("24 hours");
  });
});

describe("nextFlight", () => {
  it("shows a flight of your own that leaves within 24 hours", () => {
    expect(nextFlight([flight()], DEP - 10 * 3600)).toEqual({
      id: "f1",
      label: "KL 1001",
      text: "leaves in 10 hours",
    });
    expect(nextFlight([flight()], DEP - 30 * 60)?.text).toBe("leaves in 30 min");
  });

  it("shows nothing more than 24 hours out, or once the departure time has passed", () => {
    expect(nextFlight([flight()], DEP - 24 * 3600 - 60)).toBeNull();
    expect(nextFlight([flight()], DEP + 60)).toBeNull();
  });

  it("uses the estimated departure when there is one", () => {
    const f = flight();
    f.state.times.gateDep.estimated = DEP + 3600;
    expect(nextFlight([f], DEP - 3600)?.text).toBe("leaves in 2 hours");
  });

  it("skips followed and cancelled flights", () => {
    const followed = flight({ role: "follower" });
    const cancelled = flight();
    cancelled.state.status = "cancelled";
    expect(nextFlight([followed, cancelled], DEP - 3600)).toBeNull();
  });

  it("picks the earliest of several", () => {
    const later = flight({ id: "f2", label: "KL 1002" });
    later.state.times.gateDep.scheduled = DEP + 2 * 3600;
    expect(nextFlight([later, flight()], DEP - 3600)?.id).toBe("f1");
  });
});
