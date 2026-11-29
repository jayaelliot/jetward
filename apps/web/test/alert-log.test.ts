import type { AlertEntry } from "@jetward/core";
import { describe, expect, it } from "vitest";
import { alertHref, alertIconKey, pushNotDelivered, quietNote } from "../src/lib/alert-log.ts";

describe("alert log", () => {
  it("picks the kind icon", () => {
    expect(alertIconKey("delay")).toBe("delay");
    expect(alertIconKey("cancelled")).toBe("cancelled");
    expect(alertIconKey("took_off")).toBe("takeoff");
    expect(alertIconKey("landed")).toBe("landing");
    expect(alertIconKey("belt")).toBe("belt");
    for (const k of ["gate", "diverted", "earlier", "before_arrival", "admin", "changes", ""]) {
      expect(alertIconKey(k)).toBe("info");
    }
  });

  it("flags only pushes that did not reach a device", () => {
    for (const s of ["failed", "no_device", "no_key", "capped"]) {
      expect(pushNotDelivered(s)).toBe(true);
    }
    for (const s of ["sent", "partial", "skipped", "quiet", null, ""]) {
      expect(pushNotDelivered(s)).toBe(false);
    }
  });

  it("says a quiet-hours row was held back on purpose", () => {
    expect(quietNote("quiet")).toBe("Not sent: quiet hours");
    for (const st of ["sent", "capped", "no_device", null]) expect(quietNote(st)).toBeNull();
  });
});

describe("alert log rows: where they open", () => {
  const base: AlertEntry = {
    id: 1,
    flightId: "f1",
    label: "KL 1521",
    kind: "landed",
    summary: "Landed 15:00 BCN",
    pushStatus: "sent",
    at: 1,
  };
  const known = new Set(["f1"]);
  it("opens your own flight when it is on the device, else nothing", () => {
    expect(alertHref(base, known)).toBe("/f/f1");
    expect(alertHref(base, new Set())).toBeNull();
  });
  it("opens a friend's flight on the friend route while the server says it can be opened", () => {
    const friend = { ...base, friendId: "ada 1", friendName: "Ada", friendOpen: true };
    expect(alertHref(friend, new Set())).toBe("/f/f1/from/ada%201");
    // Your own copy of the flight doesn't change a friend row (the route resolves "your row wins").
    expect(alertHref(friend, known)).toBe("/f/f1/from/ada%201");
  });
  it("shows a friend row whose flight can't be opened any more, but not as a link", () => {
    const gone = { ...base, friendId: "ada", friendName: "Ada", friendOpen: false };
    expect(alertHref(gone, known)).toBeNull();
  });
});
