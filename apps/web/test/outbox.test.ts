import type { FlightView } from "@jetward/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb, resetFakeDb, rows } from "./fake-idb.ts";

vi.mock("../src/data/db.ts", () => import("./fake-idb.ts").then((m) => m.dbModule()));

const { addManual, editBooking, flushOutbox, removeFlight } = await import("../src/data/outbox.ts");
const { buildManual } = await import("../src/lib/manual.ts");

interface Call {
  method: string;
  path: string;
  body: Record<string, unknown> | null;
}

/** A fetch whose answers the test hands out one by one (or at once with `auto`). */
class FakeNet {
  calls: Call[] = [];
  waiting: { call: Call; resolve: (r: Response) => void; reject: (e: unknown) => void }[] = [];
  offline = false;
  /** Answer every request at once with this function instead of holding it. */
  auto: ((c: Call) => Response) | null = null;
  fetch = (path: string, init: RequestInit = {}) => {
    const call: Call = {
      method: init.method ?? "GET",
      path,
      body: init.body ? JSON.parse(String(init.body)) : null,
    };
    this.calls.push(call);
    if (this.offline) return Promise.reject(new TypeError("Failed to fetch"));
    if (this.auto) return Promise.resolve(this.auto(call));
    return new Promise<Response>((resolve, reject) => {
      this.waiting.push({ call, resolve, reject });
    });
  };
  async next() {
    await vi.waitFor(() => expect(this.waiting.length).toBeGreaterThan(0));
    return this.waiting.shift() as (typeof this.waiting)[number];
  }
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const AMS = { iata: "AMS", tz: "Europe/Amsterdam", lat: 52.3086, lon: 4.7639 };
const LHR = { iata: "LHR", tz: "Europe/London", lat: 51.47, lon: -0.4543 };

function manual() {
  const r = buildManual(
    {
      carrier: "",
      number: "",
      date: "2026-12-03",
      origin: AMS,
      dest: LHR,
      depTime: "10:00",
      arrTime: "10:30",
      aircraftType: "",
      tail: "",
    },
    Date.parse("2026-11-01T00:00:00Z") / 1000,
  );
  if (!r.ok) throw new Error(r.error);
  return r;
}

function flight(id: string): FlightView {
  return { ...manual().preview, id, etag: "1", manual: false };
}

let net: FakeNet;
beforeEach(() => {
  resetFakeDb();
  net = new FakeNet();
  vi.stubGlobal("fetch", net.fetch);
});
afterEach(() => vi.unstubAllGlobals());

describe("outbox", () => {
  it("an edit made while the flush sends the same flight's patch is not lost", async () => {
    await fakeDb.put("flights", flight("f1"));
    await editBooking("f1", { seat: "1A" });
    const first = await net.next(); // the flush is sending { seat }
    expect(first.call.body).toMatchObject({ fields: { seat: "1A" } });

    // Typed while that request is on the wire: merges into the queued item.
    await editBooking("f1", { notes: "window please" });
    net.auto = () => json({ ok: true });
    first.resolve(json({ ok: true }));
    await flushOutbox();

    await vi.waitFor(() => expect(rows("outbox")).toEqual([]));
    const sent = net.calls.filter((c) => c.method === "PATCH").map((c) => c.body?.fields);
    expect(sent.some((f) => (f as Record<string, unknown>).notes === "window please")).toBe(true);
  });

  it("undoing a manual add drops the edits queued for its temporary id", async () => {
    net.offline = true;
    const m = manual();
    const tmp = await addManual(m.body, m.preview);
    await editBooking(tmp, { seat: "2C" });
    await removeFlight(tmp);
    expect(rows("outbox")).toEqual([]);
  });

  it("a manual add the server rejects takes its queued edits and its temporary row with it", async () => {
    net.offline = true;
    const m = manual();
    const tmp = await addManual(m.body, m.preview);
    await editBooking(tmp, { seat: "2C" });
    await flushOutbox();
    net.offline = false;
    net.auto = (c) =>
      c.path === "/api/flights/manual" ? json({ error: "bad_request" }, 400) : json({ ok: true });
    await flushOutbox();
    expect(rows("outbox")).toEqual([]);
    expect(rows("flights")).toEqual([]);
  });

  it("a manual add undone while in flight is removed on the server and leaves no stuck edits", async () => {
    const m = manual();
    const tmp = await addManual(m.body, m.preview);
    const add = await net.next();
    await editBooking(tmp, { seat: "2C" });
    await removeFlight(tmp);
    net.auto = () => json({ ok: true });
    add.resolve(json({ flight: { ...m.preview, id: "real-1", etag: "1" } }));
    await vi.waitFor(() => expect(rows("outbox")).toEqual([]));
    await flushOutbox();
    expect(net.calls.some((c) => c.method === "DELETE" && c.path === "/api/flights/real-1")).toBe(
      true,
    );
    expect(rows("flights")).toEqual([]);
  });

  it("an edit under the temporary id after the swap goes to the real flight", async () => {
    net.auto = (c) =>
      c.path === "/api/flights/manual"
        ? json({ flight: { ...manual().preview, id: "real-2", etag: "1" } })
        : json({ ok: true });
    const m = manual();
    const tmp = await addManual(m.body, m.preview);
    await vi.waitFor(() => expect(rows("outbox")).toEqual([]));
    await editBooking(tmp, { seat: "3F" });
    await vi.waitFor(() => expect(rows("outbox")).toEqual([]));
    await flushOutbox();
    expect(net.calls.at(-1)).toMatchObject({ method: "PATCH", path: "/api/flights/real-2" });
  });
});
