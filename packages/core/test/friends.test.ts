import { describe, expect, it } from "vitest";
import {
  ALERT_LEVELS,
  alertLevelSub,
  alertLevelWord,
  DEFAULT_QUIET_HOURS,
  FRIEND_DEFAULTS,
  higherLevel,
  inQuietHours,
  isAlertLevel,
  QUIET_EXEMPT,
  readSettings,
} from "../src/index.ts";

describe("friends helpers", () => {
  it("a new connection can see and gets Landed alerts", () => {
    expect(FRIEND_DEFAULTS).toEqual({ canSee: true, alertLevel: "landed" });
  });
  it("lists the four levels in order", () => {
    expect(ALERT_LEVELS.map((l) => l.label)).toEqual(["None", "Landed", "Basics", "Everything"]);
    expect(ALERT_LEVELS.map((l) => l.value)).toEqual(["none", "landed", "basics", "everything"]);
  });
  it("fills the friend's name into the sub line", () => {
    const none = ALERT_LEVELS[0];
    const landed = ALERT_LEVELS[1];
    expect(landed && alertLevelSub(landed, "Ada")).toBe(
      "When Ada lands, or if the flight is cancelled or diverted.",
    );
    expect(none && alertLevelSub(none, "Ada")).toBe("Ada's flights still show in your list.");
  });
  it("has a short word per level", () => {
    expect(alertLevelWord("none")).toBe("No alerts");
    expect(alertLevelWord("landed")).toBe("Landed alerts");
    expect(alertLevelWord("basics")).toBe("Basics");
    expect(alertLevelWord("everything")).toBe("Everything");
  });
  it("knows a valid level", () => {
    expect(isAlertLevel("basics")).toBe(true);
    expect(isAlertLevel("loud")).toBe(false);
  });
});

const at = (iso: string) => Date.parse(iso) / 1000;
const night = { on: true, from: "23:00", to: "07:00" };

describe("quiet hours", () => {
  it("is off by default and reads bad values as the defaults", () => {
    expect(readSettings({}).quietHours).toEqual(DEFAULT_QUIET_HOURS);
    expect(DEFAULT_QUIET_HOURS).toEqual({ on: false, from: "23:00", to: "07:00" });
    expect(
      readSettings({ quietHours: { on: "yes", from: "25:00", to: "7am" } }).quietHours,
    ).toEqual(DEFAULT_QUIET_HOURS);
    expect(
      readSettings({ quietHours: { on: true, from: "22:30", to: "06:15" } }).quietHours,
    ).toEqual({
      on: true,
      from: "22:30",
      to: "06:15",
    });
    expect(readSettings({ quietHours: "night" }).quietHours).toEqual(DEFAULT_QUIET_HOURS);
  });
  it("lets landed, cancelled and diverted through", () => {
    expect([...QUIET_EXEMPT].sort()).toEqual(["cancelled", "diverted", "landed"]);
  });
  it("knows a window that crosses midnight, in the receiver's zone", () => {
    const tz = "Europe/Amsterdam"; // UTC+1 in January
    expect(inQuietHours(night, tz, at("2027-01-10T22:00:00Z"))).toBe(true); // 23:00 local: in
    expect(inQuietHours(night, tz, at("2027-01-10T21:59:00Z"))).toBe(false); // 22:59
    expect(inQuietHours(night, tz, at("2027-01-11T03:00:00Z"))).toBe(true);
    expect(inQuietHours(night, tz, at("2027-01-11T05:59:00Z"))).toBe(true); // 06:59
    expect(inQuietHours(night, tz, at("2027-01-11T06:00:00Z"))).toBe(false); // 07:00: out
    expect(inQuietHours(night, tz, at("2027-01-11T12:00:00Z"))).toBe(false);
  });
  it("knows a window inside one day", () => {
    const nap = { on: true, from: "13:00", to: "15:00" };
    expect(inQuietHours(nap, "UTC", at("2027-01-10T13:00:00Z"))).toBe(true);
    expect(inQuietHours(nap, "UTC", at("2027-01-10T14:59:00Z"))).toBe(true);
    expect(inQuietHours(nap, "UTC", at("2027-01-10T15:00:00Z"))).toBe(false);
  });
  it("is never on when off, when from == to, or without a zone", () => {
    const t = at("2027-01-11T03:00:00Z");
    expect(inQuietHours({ ...night, on: false }, "UTC", t)).toBe(false);
    expect(inQuietHours({ on: true, from: "07:00", to: "07:00" }, "UTC", t)).toBe(false);
    expect(inQuietHours(night, null, t)).toBe(false);
    expect(inQuietHours(night, "Not/AZone", t)).toBe(false);
  });
  it("follows the wall clock on a spring-forward day", () => {
    // Amsterdam, Sun 29 Mar 2027: 02:00 CET becomes 03:00 CEST at 01:00Z.
    const tz = "Europe/Amsterdam";
    expect(inQuietHours(night, tz, at("2027-03-29T00:30:00Z"))).toBe(true); // 01:30 CET
    expect(inQuietHours(night, tz, at("2027-03-29T01:30:00Z"))).toBe(true); // 03:30 CEST
    expect(inQuietHours(night, tz, at("2027-03-29T04:59:00Z"))).toBe(true); // 06:59 CEST
    expect(inQuietHours(night, tz, at("2027-03-29T05:00:00Z"))).toBe(false); // 07:00 CEST
  });
  it("follows the wall clock on a fall-back day", () => {
    // Amsterdam, Sun 31 Oct 2027: 03:00 CEST becomes 02:00 CET at 01:00Z.
    const tz = "Europe/Amsterdam";
    expect(inQuietHours(night, tz, at("2027-10-31T00:30:00Z"))).toBe(true); // 02:30 CEST
    expect(inQuietHours(night, tz, at("2027-10-31T01:30:00Z"))).toBe(true); // 02:30 CET
    expect(inQuietHours(night, tz, at("2027-10-31T05:59:00Z"))).toBe(true); // 06:59 CET
    expect(inQuietHours(night, tz, at("2027-10-31T06:00:00Z"))).toBe(false); // 07:00 CET
  });
  it("orders levels", () => {
    expect(higherLevel("landed", "basics")).toBe("basics");
    expect(higherLevel("everything", "none")).toBe("everything");
    expect(higherLevel("none", "none")).toBe("none");
  });
});
