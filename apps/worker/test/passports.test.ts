import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import visaMatrix from "../../../packages/core/test/data/visa-matrix.synthetic.json";
import { PASSPORT_COUNTRIES } from "../src/lib/country-codes.ts";
import { Client, claim, db, owner, resetDb } from "./helpers.ts";

type List = { countries: string[] };

async function member(admin: Client, name: string) {
  const inv = await admin.json<{ url: string }>("/api/admin/invites", { kind: "signup" });
  return (await claim(inv.body.url, name)).client;
}

const put = (c: Client, countries: unknown) =>
  c.json<List>("/api/me/passports", { countries }, "PUT");
const get = async (c: Client) => (await c.json<List>("/api/me/passports")).body.countries;

describe("passports in the profile", () => {
  beforeEach(resetDb);

  it("knows 199 distinct two-letter uppercase codes", () => {
    expect(PASSPORT_COUNTRIES).toHaveLength(199);
    expect(new Set(PASSPORT_COUNTRIES).size).toBe(199);
    expect(PASSPORT_COUNTRIES.every((c) => /^[A-Z]{2}$/.test(c))).toBe(true);
  });

  it("allows exactly the countries of the visa matrix (the synthetic test matrix has the real list)", () => {
    expect([...PASSPORT_COUNTRIES].sort()).toEqual([...visaMatrix.countries].sort());
  });

  it("is empty by default, also in /me", async () => {
    const { client } = await owner();
    expect(await get(client)).toEqual([]);
    const me = await client.json<{ passports: string[] }>("/api/me");
    expect(me.body.passports).toEqual([]);
  });

  it("sets 1, 2 and 3 passports and shows them in /me", async () => {
    const { client } = await owner();
    for (const set of [["BE"], ["BE", "FR"], ["BE", "FR", "US"]]) {
      const r = await put(client, set);
      expect(r.status).toBe(200);
      expect(r.body.countries).toEqual(set);
      expect(await get(client)).toEqual(set);
    }
    const me = await client.json<{ passports: string[] }>("/api/me");
    expect(me.body.passports).toEqual(["BE", "FR", "US"]);
  });

  it("replaces the whole set, reorders, and an empty list removes all", async () => {
    const { client } = await owner();
    await put(client, ["BE", "FR", "US"]);
    await put(client, ["US", "BE", "FR"]);
    expect(await get(client)).toEqual(["US", "BE", "FR"]);
    await put(client, ["JP"]);
    expect(await get(client)).toEqual(["JP"]);
    expect((await put(client, [])).status).toBe(200);
    expect(await get(client)).toEqual([]);
    const n = await db().first<{ n: number }>("SELECT COUNT(*) AS n FROM user_passport");
    expect(n?.n).toBe(0);
  });

  it("rejects a 4th passport (API) and keeps the old set", async () => {
    const { client } = await owner();
    await put(client, ["BE"]);
    const r = await put(client, ["BE", "FR", "US", "JP"]);
    expect(r.status).toBe(400);
    expect(r.body).toEqual({ error: "too_many_passports" });
    expect(await get(client)).toEqual(["BE"]);
  });

  it("cannot hold a 4th row in the database either", async () => {
    const { client } = await owner();
    const id = (await client.json<{ id: string }>("/api/me")).body.id;
    const ins = (country: string, position: number) =>
      env.DB.prepare(
        "INSERT INTO user_passport (user_id, country, position, created_at) VALUES (?, ?, ?, 1)",
      )
        .bind(id, country, position)
        .run();
    await ins("BE", 0);
    await ins("FR", 1);
    await ins("US", 2);
    await expect(ins("JP", 3)).rejects.toThrow();
    await expect(ins("JP", 2)).rejects.toThrow(); // position already taken
    await expect(ins("jp", 0)).rejects.toThrow(); // lowercase violates the CHECK
    await expect(ins("BE", 1)).rejects.toThrow(); // same country twice
  });

  it("rejects a bad code", async () => {
    const { client } = await owner();
    await put(client, ["BE"]);
    for (const bad of [["ZZ"], ["BEL"], ["B"], [""], ["BE", "XX"]]) {
      const r = await put(client, bad);
      expect(r.status).toBe(400);
      expect(r.body).toEqual({ error: "bad_country" });
    }
    expect((await put(client, "BE")).status).toBe(400);
    expect((await client.json("/api/me/passports", {}, "PUT")).status).toBe(400);
    expect(await get(client)).toEqual(["BE"]);
  });

  it("accepts lowercase and stores it uppercased", async () => {
    const { client } = await owner();
    const r = await put(client, ["be", " fr "]);
    expect(r.body.countries).toEqual(["BE", "FR"]);
    expect(await get(client)).toEqual(["BE", "FR"]);
  });

  it("de-duplicates, keeping the first occurrence's order", async () => {
    const { client } = await owner();
    const r = await put(client, ["be", "FR", "BE", "fr"]);
    expect(r.status).toBe(200);
    expect(r.body.countries).toEqual(["BE", "FR"]);
    // Four entries that are really three are fine; the count is taken after de-duplication.
    expect((await put(client, ["BE", "BE", "FR", "US"])).body.countries).toEqual([
      "BE",
      "FR",
      "US",
    ]);
  });

  it("needs a session", async () => {
    const c = new Client();
    expect((await c.call("/api/me/passports")).status).toBe(401);
    expect((await c.call("/api/me/passports", { countries: ["BE"] }, "PUT")).status).toBe(401);
  });

  it("is private to its owner", async () => {
    const { client: dee } = await owner();
    const ada = await member(dee, "Ada");
    await put(dee, ["BE", "FR"]);
    expect(await get(ada)).toEqual([]);
    expect((await ada.json<{ passports: string[] }>("/api/me")).body.passports).toEqual([]);
    await put(ada, ["JP"]);
    expect(await get(dee)).toEqual(["BE", "FR"]);
    // Admin's listing of members does not carry them.
    const users = await dee.call("/api/admin/overview");
    expect(await users.text()).not.toMatch(/passport|"BE"|"JP"/);
  });

  it("goes with the account (DELETE /me)", async () => {
    const { client: dee } = await owner();
    const ada = await member(dee, "Ada");
    await put(dee, ["BE"]);
    await put(ada, ["JP", "US"]);
    expect((await ada.call("/api/me", undefined, "DELETE")).status).toBe(200);
    const rows = await db().all<{ country: string }>("SELECT country FROM user_passport");
    expect(rows).toEqual([{ country: "BE" }]);
  });
});
