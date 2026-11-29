import { afterEach, describe, expect, it, vi } from "vitest";

const fixture = [
  [
    "PVG",
    "Shanghai Pudong International Airport",
    "Shanghai",
    "CN",
    "Asia/Shanghai",
    31.1434,
    121.805,
  ],
  [
    "SHA",
    "Shanghai Hongqiao International Airport",
    "Shanghai",
    "CN",
    "Asia/Shanghai",
    31.1981,
    121.3343,
  ],
];

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("airport reference data", () => {
  it("returns coordinates only for airports with both finite coordinates", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: false, json: async () => [] })),
    );
    vi.resetModules();

    const { airport, airportLatLon } = await import("../../src/ref/airports.ts");
    expect(airportLatLon("ams")).toEqual({ lat: 52.3086, lon: 4.7639 });
    expect(airportLatLon("ZZZ")).toBeNull();

    const ams = airport("AMS");
    expect(ams).not.toBeNull();
    const mutable = ams as { lat: number; lon: number };
    const { lat, lon } = mutable;
    Object.assign(mutable, { lat: undefined });
    expect(airportLatLon("AMS")).toBeNull();
    Object.assign(mutable, { lat });
    Object.assign(mutable, { lon: undefined });
    expect(airportLatLon("AMS")).toBeNull();
    Object.assign(mutable, { lon });
  });

  it("uses the seed while loading, then serves and searches the cached fixture", async () => {
    let resolveFetch!: (response: { ok: boolean; json: () => Promise<unknown> }) => void;
    const fetchMock = vi.fn(
      () =>
        new Promise<{ ok: boolean; json: () => Promise<unknown> }>((resolve) => {
          resolveFetch = resolve;
        }),
    );
    vi.stubGlobal("fetch", fetchMock);
    vi.resetModules();

    const { airport, loadAirports, searchAirports } = await import("../../src/ref/airports.ts");
    expect(airport("AMS")?.tz).toBe("Europe/Amsterdam");
    expect(airport("PVG")?.name).toBe("Shanghai Pudong");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    resolveFetch({ ok: true, json: async () => fixture });
    await loadAirports();

    expect(airport("PVG")?.name).toBe("Shanghai Pudong International Airport");
    expect(airport("AMS")).toBeNull();
    expect(searchAirports("shang").map(({ iata }) => iata)).toEqual(["PVG", "SHA"]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(() => new Intl.DateTimeFormat("en", { timeZone: airport("PVG")?.tz })).not.toThrow();
  });

  it("keeps the seed if the bundle request fails", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error("offline"));
    vi.stubGlobal("fetch", fetchMock);
    vi.resetModules();

    const { airport, loadAirports } = await import("../../src/ref/airports.ts");
    await loadAirports();

    expect(airport("AMS")?.tz).toBe("Europe/Amsterdam");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("retries a failed bundle request after the retry delay, not before", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(1_000_000);
      const fetchMock = vi
        .fn()
        .mockRejectedValueOnce(new Error("offline"))
        .mockResolvedValue({ ok: true, json: async () => fixture });
      vi.stubGlobal("fetch", fetchMock);
      vi.resetModules();

      const { airport, airportsFull, loadAirports } = await import("../../src/ref/airports.ts");
      await loadAirports();
      expect(airportsFull()).toBe(false);
      expect(airport("SHA")).toBeNull();

      // Too soon: the failed attempt is still the answer, no new request.
      vi.setSystemTime(1_000_000 + 1000);
      await loadAirports();
      expect(fetchMock).toHaveBeenCalledTimes(1);

      vi.setSystemTime(1_000_000 + 60_000);
      await loadAirports();
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(airportsFull()).toBe(true);
      expect(airport("PVG")?.name).toBe("Shanghai Pudong International Airport");
    } finally {
      vi.useRealTimers();
    }
  });

  it("retries after a bad status or an empty bundle too", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(1_000_000);
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce({ ok: false, json: async () => [] })
        .mockResolvedValue({ ok: true, json: async () => fixture });
      vi.stubGlobal("fetch", fetchMock);
      vi.resetModules();

      const { airport, loadAirports } = await import("../../src/ref/airports.ts");
      await loadAirports();
      vi.setSystemTime(1_000_000 + 60_000);
      await loadAirports();
      expect(airport("SHA")).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("airport search ranking", () => {
  it("puts the exact code and city matches ahead of names that merely contain the text", async () => {
    const rows = [
      ["ABC", "Williams Field", "Abcville", "US", "America/Chicago", 1, 1],
      ["AMS", "Amsterdam Airport Schiphol", "Amsterdam", "NL", "Europe/Amsterdam", 52.3, 4.76],
      ["AVV", "Avalon Airport", "Melbourne", "AU", "Australia/Melbourne", -38, 144.4],
      ["BCN", "Barcelona El Prat", "Barcelona", "ES", "Europe/Madrid", 41.3, 2.08],
      ["LHR", "Heathrow Airport", "London", "GB", "Europe/London", 51.47, -0.45],
      ["XLO", "Salonta Field", "Salonta", "RO", "Europe/Bucharest", 46.8, 21.6],
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, json: async () => rows })),
    );
    vi.resetModules();
    const { loadAirports, searchAirports } = await import("../../src/ref/airports.ts");
    await loadAirports();
    expect(searchAirports("ams")[0]?.iata).toBe("AMS");
    expect(searchAirports("lon").map((a) => a.iata)).toEqual(["LHR", "AVV", "BCN", "XLO"]);
  });
});
