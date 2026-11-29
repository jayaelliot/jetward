import { env, exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { REFRESH_SCRIPT } from "../src/share/page.ts";
import { DARK, LIGHT } from "../src/share/tokens.ts";
import { type Client, db, ORIGIN, owner, resetDb } from "./helpers.ts";

const now = () => Math.floor(Date.now() / 1000);
const H = 3600;

/** Everything private we put on the flight and the link; none of it may appear on the page. */
const SECRETS = [
  "XQ7B2L", // PNR
  "14C", // seat
  "Premium Economy", // cabin
  "Wedding in Girona", // reason
  "Remember the red folder", // notes
  "PH-LEAK", // registration
  "leak-raw-provider-body", // raw provider JSON
  "INBOUND-LEAK", // inbound aircraft
  "dee@example.com", // the sharer's email
  "ICAO24LEAK",
];

interface Seed {
  id: string;
  dep: number;
  arr: number;
  /** extra flight columns */
  cols?: Record<string, string | number | null>;
}

async function seedFlight(userId: string, s: Seed, role = "traveller") {
  const cols: Record<string, string | number | null> = {
    id: s.id,
    canonical_key: s.id,
    operating_carrier: "KL",
    flight_number: "1521",
    dep_date: "2027-01-15",
    origin_iata: "AMS",
    dest_iata: "BCN",
    origin_tz: "Europe/Amsterdam",
    dest_tz: "Europe/Madrid",
    status: "scheduled",
    dep_gate_first: s.dep,
    dep_gate_sched: s.dep,
    arr_gate_first: s.arr,
    arr_gate_sched: s.arr,
    dep_rwy_sched: s.dep + 600,
    arr_rwy_sched: s.arr - 600,
    dep_terminal: "2",
    dep_gate: "D7",
    arr_belt: "12",
    aircraft_type: "Boeing 737-800",
    tail: "PH-LEAK",
    icao24: "ICAO24LEAK",
    inbound_json: JSON.stringify({ flight: "INBOUND-LEAK", origin: "LHR", status: "landed" }),
    created_at: 1,
    updated_at: now(),
    ...s.cols,
  };
  const names = Object.keys(cols);
  await db().run(
    `INSERT INTO flight (${names.join(",")}) VALUES (${names.map(() => "?").join(",")})`,
    ...names.map((n) => cols[n] ?? null),
  );
  await db().run(
    `INSERT INTO user_flight (id, user_id, flight_id, role, seat, cabin, reason, notes, pnr, created_at, updated_at)
     VALUES (?, ?, ?, ?, '14C', 'Premium Economy', 'Wedding in Girona', 'Remember the red folder', 'XQ7B2L', 1, 1)`,
    `uf-${s.id}`,
    userId,
    s.id,
    role,
  );
  await db().run(
    "INSERT INTO provider_raw (provider, flight_id, endpoint, status, body, fetched_at) VALUES ('aerodatabox', ?, '/x', 200, 'leak-raw-provider-body', 1)",
    s.id,
  );
}

async function setup() {
  const { client } = await owner();
  const me = await client.json<{ id: string }>("/api/me");
  return { client, userId: me.body.id };
}

const getPage = (path: string) =>
  exports.default.fetch(new Request(`${ORIGIN}${path}`, { headers: { Origin: ORIGIN } }));

async function link(client: Client, flightId: string) {
  const r = await client.json<{ url: string; linkId: string }>(
    `/api/flights/${flightId}/share-link`,
    {},
  );
  expect(r.status).toBe(200);
  return { ...r.body, path: new URL(r.body.url).pathname };
}

describe("share page, GET /s/:token", () => {
  beforeEach(resetDb);

  it("renders a flight in the air with the first name, local times and the right headers", async () => {
    const { client, userId } = await setup();
    const t = now();
    await seedFlight(userId, {
      id: "air",
      dep: t - H,
      arr: t + H,
      cols: { status: "departed", dep_rwy_act: t - H + 700, dep_gate_est: t - H + 1500 },
    });
    const { path } = await link(client, "air");
    const res = await getPage(path);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain("<b>Dee</b>");
    expect(body).toContain("shared a flight");
    expect(body).toContain("KL 1521");
    expect(body).toContain("AMS");
    expect(body).toContain("BCN");
    expect(body).toContain("In the air");
    expect(body).toContain("to landing");
    expect(body).toContain("Boeing 737-800");
    expect(body).toContain("Terminal 2");
    expect(body).toContain("Gate D7");
    expect(body).toContain("Belt 12");
    expect(body).toContain("took off");
    expect(body).toContain('<meta name="robots" content="noindex">');
    expect(body).toContain("Shared from Jetward, a private flight tracker");
    expect(body).toContain("og:title");
    expect(body).toMatch(/<title>Dee · KL 1521 AMS → BCN<\/title>/);
    expect(body).not.toContain("<main data-final");

    expect(res.headers.get("X-Robots-Tag")).toBe("noindex, nosnippet, noarchive");
    expect(res.headers.get("Referrer-Policy")).toBe("no-referrer");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(res.headers.get("Set-Cookie")).toBeNull();
    expect(res.headers.get("Content-Type")).toContain("text/html");
    const csp = res.headers.get("Content-Security-Policy") ?? "";
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("script-src 'sha256-");
    // The hash in the header is the hash of the one inline script.
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(REFRESH_SCRIPT));
    expect(csp).toContain(`'sha256-${btoa(String.fromCharCode(...new Uint8Array(digest)))}'`);
    expect(body).toContain(`<script>${REFRESH_SCRIPT}</script>`);
    expect((body.match(/<script/g) ?? []).length).toBe(1);
  });

  it("never shows a private field, the email or the account", async () => {
    const { client, userId } = await setup();
    const t = now();
    for (const [id, cols] of [
      ["a", { status: "departed", dep_rwy_act: t - H }],
      [
        "b",
        {
          status: "arrived",
          arr_rwy_act: t - H,
          arr_gate_act: t - H + 300,
          dep_rwy_act: t - 3 * H,
        },
      ],
      ["c", { status: "cancelled" }],
      ["d", {}],
    ] as const) {
      await seedFlight(userId, { id, dep: t - 2 * H, arr: t + H, cols });
      const { path } = await link(client, id);
      const body = await (await getPage(path)).text();
      for (const secret of SECRETS) expect(body).not.toContain(secret);
      expect(body).not.toContain(userId);
      expect(body).not.toContain(`"${id}"`);
    }
  });

  it("shows the over-24-hours departure with its date and no countdown", async () => {
    const { client, userId } = await setup();
    const t = now();
    await seedFlight(userId, { id: "far", dep: t + 3 * 86400, arr: t + 3 * 86400 + 2 * H });
    const body = await (await getPage((await link(client, "far")).path)).text();
    expect(body).not.toContain("to departure");
    expect(body).toMatch(/(Sun|Mon|Tue|Wed|Thu|Fri|Sat) \d{1,2} [A-Z][a-z]{2} · \d{2}:\d{2}/);
    expect(body).toContain("Gate D7"); // set, so no "Gate not set yet"
  });

  it("says Landed with the arrival time once it has landed, and stops refreshing when long over", async () => {
    const { client, userId } = await setup();
    const t = now();
    await seedFlight(userId, {
      id: "land",
      dep: t - 4 * H,
      arr: t - 2 * H,
      cols: {
        status: "arrived",
        arr_rwy_act: t - 2 * H,
        arr_gate_act: t - 2 * H + 300,
        dep_rwy_act: t - 4 * H,
      },
    });
    const body = await (await getPage((await link(client, "land")).path)).text();
    expect(body).toContain("Landed");
    expect(body).toContain("<main data-final");
  });

  it("shows a cancelled flight with the bad pill and no countdown", async () => {
    const { client, userId } = await setup();
    const t = now();
    await seedFlight(userId, {
      id: "cx",
      dep: t + 2 * H,
      arr: t + 4 * H,
      cols: { status: "cancelled" },
    });
    const body = await (await getPage((await link(client, "cx")).path)).text();
    expect(body).toContain("Cancelled");
    expect(body).not.toContain("to departure");
    expect(body).toContain("<main data-final");
  });

  it("answers 410 with the ended page for an unknown token", async () => {
    const res = await getPage("/s/not-a-real-token-not-a-real-token-1234");
    expect(res.status).toBe(410);
    const body = await res.text();
    expect(body).toContain("This link has ended");
    expect(body).toContain("<title>Jetward</title>");
    expect(body).not.toContain("og:title");
    expect(res.headers.get("X-Robots-Tag")).toBe("noindex, nosnippet, noarchive");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(res.headers.get("Set-Cookie")).toBeNull();
  });

  it("answers 410 once the link is turned off, with none of the flight in it", async () => {
    const { client, userId } = await setup();
    const t = now();
    await seedFlight(userId, { id: "off", dep: t + 2 * H, arr: t + 4 * H });
    const { path, linkId } = await link(client, "off");
    expect((await getPage(path)).status).toBe(200);
    expect((await client.json(`/api/share-links/${linkId}`, undefined, "DELETE")).status).toBe(200);
    const res = await getPage(path);
    expect(res.status).toBe(410);
    const body = await res.text();
    expect(body).toContain("This link has ended");
    expect(body).not.toContain("KL 1521");
    expect(body).not.toContain("Dee");
  });

  it("answers 410 more than 24 h after landing, and after the last change when cancelled", async () => {
    const { client, userId } = await setup();
    const t = now();
    await seedFlight(userId, {
      id: "old",
      dep: t - 30 * H,
      arr: t - 28 * H,
      cols: { status: "arrived", arr_rwy_act: t - 28 * H, arr_gate_act: t - 28 * H + 300 },
    });
    await seedFlight(userId, {
      id: "cxold",
      dep: t - 40 * H,
      arr: t - 38 * H,
      cols: { status: "cancelled", updated_at: t - 30 * H },
    });
    // Created while still valid, then the flight moves on.
    await seedFlight(userId, {
      id: "live",
      dep: t - H,
      arr: t + H,
      cols: { status: "departed", dep_rwy_act: t - H },
    });
    const live = await link(client, "live");
    await db().run(
      "INSERT INTO share_link (id, token_hash, user_id, flight_id, created_at) VALUES ('l-old', 'h-old', ?, 'old', 1)",
      userId,
    );
    await db().run(
      "INSERT INTO share_link (id, token_hash, user_id, flight_id, created_at) VALUES ('l-cx', 'h-cx', ?, 'cxold', 1)",
      userId,
    );
    expect((await getPage(live.path)).status).toBe(200);
    // Creating a link for an ended flight is refused too.
    expect((await client.json("/api/flights/old/share-link", {})).status).toBe(409);
    expect((await client.json("/api/flights/cxold/share-link", {})).status).toBe(409);
    // The page of a link already on an ended flight: build its token the way the Worker does.
    const { tokenFor } = await import("../src/share/links.ts");
    const { sha256 } = await import("../src/lib/util.ts");
    for (const [id, flight] of [
      ["l-old", "old"],
      ["l-cx", "cxold"],
    ] as const) {
      const token = await tokenFor("test-share-secret", id);
      await db().run("UPDATE share_link SET token_hash = ? WHERE id = ?", await sha256(token), id);
      const res = await getPage(`/s/${token}`);
      expect(res.status, flight).toBe(410);
    }
  });

  it("answers 410 when the sharer stops being the traveller or removes the flight", async () => {
    const { client, userId } = await setup();
    const t = now();
    await seedFlight(userId, { id: "role", dep: t + 2 * H, arr: t + 4 * H });
    const { path } = await link(client, "role");
    await db().run("UPDATE user_flight SET role = 'follower' WHERE flight_id = 'role'");
    expect((await getPage(path)).status).toBe(410);
    await db().run("UPDATE user_flight SET role = 'traveller' WHERE flight_id = 'role'");
    expect((await getPage(path)).status).toBe(200);
    await db().run("DELETE FROM user_flight WHERE flight_id = 'role'");
    expect((await getPage(path)).status).toBe(410);
  });

  it("escapes the first name", async () => {
    const { client, userId } = await setup();
    const t = now();
    await db().run("UPDATE user SET first_name = ? WHERE id = ?", "<img src=x onerror=1>", userId);
    await seedFlight(userId, { id: "esc", dep: t + 2 * H, arr: t + 4 * H });
    const body = await (await getPage((await link(client, "esc")).path)).text();
    expect(body).not.toContain("<img src=x");
    expect(body).toContain("&#60;img");
  });
});

describe("the page's design tokens", () => {
  /** Reads `--name: value` declarations from one CSS block. */
  function decls(block: string): Record<string, string> {
    const out: Record<string, string> = {};
    for (const d of block.split(";")) {
      const i = d.indexOf(":");
      if (i > 0) out[d.slice(0, i).trim()] = d.slice(i + 1).trim();
    }
    return out;
  }
  const css = env.WEB_TOKENS_CSS.replace(/\/\*[\s\S]*?\*\//g, "");
  const light = decls(/\n:root \{([^}]*)\}/.exec(`\n${css}`)?.[1] ?? "");
  const dark = decls(
    /@media \(prefers-color-scheme: dark\) \{\s*:root:not\(\[data-theme="light"\]\) \{([^}]*)\}/.exec(
      css,
    )?.[1] ?? "",
  );

  it("equal the web app's tokens.css, light and dark", () => {
    for (const [k, v] of Object.entries(LIGHT)) expect(light[k], k).toBe(v);
    for (const [k, v] of Object.entries(DARK)) expect(dark[k], k).toBe(v);
  });

  it("override only tokens that really differ in dark", () => {
    for (const k of Object.keys(DARK)) expect(dark[k]).toBeDefined();
  });
});
