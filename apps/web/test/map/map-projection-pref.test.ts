import { afterEach, describe, expect, it, vi } from "vitest";

/* Globe or flat (the button): kept per device in localStorage, the globe by default. */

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
  return import("../../src/map/map-projection-pref.ts");
}

afterEach(() => vi.unstubAllGlobals());

describe("the globe / flat choice", () => {
  it("is the globe until the flat map is chosen, and remembers it", async () => {
    const ls = store();
    vi.stubGlobal("localStorage", ls);
    const a = await load();
    expect(a.getMapProjection()).toBe("globe");
    a.setMapProjection("flat");
    expect(ls.data.get(a.MAP_PROJECTION_KEY)).toBe("flat");
    expect((await load()).getMapProjection()).toBe("flat");
  });

  it("tells subscribers once per change", async () => {
    vi.stubGlobal("localStorage", store());
    const m = await load();
    const seen = vi.fn();
    const stop = m.subscribeMapProjection(seen);
    m.setMapProjection("globe");
    expect(seen).not.toHaveBeenCalled();
    m.setMapProjection("flat");
    m.setMapProjection("globe");
    expect(seen).toHaveBeenCalledTimes(2);
    stop();
  });

  it("reads an unknown value as the globe, and survives a store that throws", async () => {
    vi.stubGlobal("localStorage", store({ "lf.mapProjection": "nonsense" }));
    expect((await load()).getMapProjection()).toBe("globe");
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    });
    const m = await load();
    expect(m.getMapProjection()).toBe("globe");
    m.setMapProjection("flat");
    expect(m.getMapProjection()).toBe("flat");
  });
});
