import { afterEach, describe, expect, it, vi } from "vitest";
import { getMe } from "../src/data/auth.ts";

const me = {
  id: "user-1",
  firstName: "Dee",
  email: null,
  role: "member",
  homeTz: null,
  settings: {},
  passkeys: [],
  suggestSecondPasskey: false,
};

afterEach(() => vi.unstubAllGlobals());

describe("getMe single-flight request", () => {
  it("shares one in-flight fetch and fetches again after it settles", async () => {
    let fetches = 0;
    vi.stubGlobal("fetch", async () => {
      fetches++;
      return new Response(JSON.stringify(me), {
        headers: { "Content-Type": "application/json" },
      });
    });

    const [first, second] = await Promise.all([getMe(), getMe()]);

    expect(fetches).toBe(1);
    expect(first).toEqual(me);
    expect(second).toEqual(me);
    await getMe();
    expect(fetches).toBe(2);
  });
});
