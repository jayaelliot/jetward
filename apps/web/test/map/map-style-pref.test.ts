import { afterEach, describe, expect, it, vi } from "vitest";

/* Map or Satellite: kept per device in localStorage, Satellite by default. */

function store(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
}

async function load() {
  vi.resetModules();
  return import("../../src/map/map-style-pref.ts");
}

afterEach(() => vi.unstubAllGlobals());

describe("the stored map style", () => {
  it("is Satellite by default", async () => {
    vi.stubGlobal("localStorage", store());
    const { getMapStyle } = await load();
    expect(getMapStyle()).toBe("satellite");
  });

  it("reads lf.mapStyle: only the exact value 'map' turns Satellite off", async () => {
    vi.stubGlobal("localStorage", store({ "lf.mapStyle": "map" }));
    expect((await load()).getMapStyle()).toBe("map");
    vi.stubGlobal("localStorage", store({ "lf.mapStyle": "satellite" }));
    expect((await load()).getMapStyle()).toBe("satellite");
    vi.stubGlobal("localStorage", store({ "lf.mapStyle": "garbage" }));
    expect((await load()).getMapStyle()).toBe("satellite");
  });

  it("persists a choice and tells the stage", async () => {
    const ls = store();
    vi.stubGlobal("localStorage", ls);
    const { getMapStyle, setMapStyle, subscribeMapStyle } = await load();
    const seen: string[] = [];
    subscribeMapStyle(() => seen.push(getMapStyle()));
    setMapStyle("map");
    expect(ls.data.get("lf.mapStyle")).toBe("map");
    setMapStyle("map"); // no change, nothing said
    setMapStyle("satellite");
    expect(ls.data.get("lf.mapStyle")).toBe("satellite");
    expect(seen).toEqual(["map", "satellite"]);
    // A fresh start reads what was stored.
    setMapStyle("map");
    expect((await load()).getMapStyle()).toBe("map");
  });

  it("survives storage that throws (private mode): the choice holds for the session", async () => {
    const broken = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    };
    vi.stubGlobal("localStorage", broken);
    const { getMapStyle, setMapStyle } = await load();
    expect(getMapStyle()).toBe("satellite");
    setMapStyle("map");
    expect(getMapStyle()).toBe("map");
  });

  it("works with no localStorage at all", async () => {
    vi.stubGlobal("localStorage", undefined);
    const { getMapStyle } = await load();
    expect(getMapStyle()).toBe("satellite");
  });
});

describe("whether the server offers Satellite", () => {
  it("is off until the server says yes, and remembers the answer", async () => {
    const ls = store();
    vi.stubGlobal("localStorage", ls);
    const mod = await load();
    expect(mod.satelliteAllowed()).toBe(false);
    const seen: boolean[] = [];
    mod.subscribeMapStyle(() => seen.push(mod.satelliteAllowed()));
    mod.setSatelliteAllowed(true);
    mod.setSatelliteAllowed(true); // no change, nothing said
    expect(seen).toEqual([true]);
    expect(ls.data.get("lf.satelliteImagery")).toBe("1");
    expect((await load()).satelliteAllowed()).toBe(true);
    mod.setSatelliteAllowed(false);
    expect(ls.data.get("lf.satelliteImagery")).toBe("0");
  });

  it("reads satelliteImagery from /api/config, and keeps the old answer when it cannot", async () => {
    vi.stubGlobal("localStorage", store({ "lf.satelliteImagery": "1" }));
    const mod = await load();
    expect(mod.satelliteAllowed()).toBe(true);
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("offline");
    });
    await mod.refreshSatelliteAllowed();
    expect(mod.satelliteAllowed()).toBe(true);
    // An old server that does not send the field means off.
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ vapidPublicKey: "B" })));
    await mod.refreshSatelliteAllowed();
    expect(mod.satelliteAllowed()).toBe(false);
    vi.stubGlobal(
      "fetch",
      async () => new Response(JSON.stringify({ vapidPublicKey: "B", satelliteImagery: true })),
    );
    await mod.refreshSatelliteAllowed();
    expect(mod.satelliteAllowed()).toBe(true);
  });
});
