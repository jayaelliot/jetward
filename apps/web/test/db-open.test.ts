import { beforeEach, describe, expect, it, vi } from "vitest";

const openDB = vi.fn();
vi.mock("idb", () => ({ openDB: (...a: unknown[]) => openDB(...a) }));

const { idb } = await import("../src/data/db.ts");

describe("idb() open failure", () => {
  beforeEach(() => openDB.mockReset());

  it("does not cache a rejected open: the next call tries again, then caches the success", async () => {
    const fake = { name: "db" };
    openDB.mockRejectedValueOnce(new Error("blocked")).mockResolvedValueOnce(fake);
    await expect(idb()).rejects.toThrow("blocked");
    await expect(idb()).resolves.toBe(fake);
    await expect(idb()).resolves.toBe(fake);
    expect(openDB).toHaveBeenCalledTimes(2);
  });
});
