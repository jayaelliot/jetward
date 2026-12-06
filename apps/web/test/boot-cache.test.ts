import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/data/db.ts", () => ({
  idb: async () => {
    throw new Error("idb unavailable");
  },
  getMeta: async () => {
    throw new Error("idb unavailable");
  },
  setMeta: async () => {},
  clearAll: async () => {},
}));

const { bootSync } = await import("../src/data/sync.ts");
const { bootMe } = await import("../src/lib/me.ts");

describe("a failing IndexedDB read does not stop the network step", () => {
  beforeEach(() => {
    vi.stubGlobal("document", {
      visibilityState: "hidden",
      documentElement: { removeAttribute() {}, setAttribute() {} },
    });
    vi.stubGlobal("localStorage", { setItem() {}, getItem: () => null });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 500 })),
    );
  });

  it("bootSync still calls the network", async () => {
    await bootSync();
    expect(fetch).toHaveBeenCalled();
  });

  it("bootMe still calls the network", async () => {
    await bootMe();
    expect(fetch).toHaveBeenCalled();
  });
});
