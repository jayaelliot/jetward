import { env } from "cloudflare:workers";
import { generateVapidKeys } from "@jetward/push";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pushToUser } from "../src/alerts/dispatch.ts";
import type { Env } from "../src/env.ts";
import { db, resetDb } from "./helpers.ts";

const msg = {
  title: "KL 1521",
  body: "Gate D7",
  url: "/f/x",
  tag: "f-x",
  ttl: 3600,
  urgent: false,
};

describe("push fan-out", () => {
  let testEnv: Env;
  let sent: string[];
  beforeEach(async () => {
    await resetDb();
    const vapid = await generateVapidKeys();
    testEnv = { ...env, VAPID_PUBLIC_KEY: vapid.publicKey, VAPID_PRIVATE_KEY: vapid.privateKey };
    const client = await generateVapidKeys(); // any P-256 public key works as a subscription key
    const auth = "AAAAAAAAAAAAAAAAAAAAAA";
    await db().run(
      "INSERT INTO user (id, first_name, role, created_at) VALUES ('u1', 'Ada', 'member', 0)",
    );
    for (const [id, gone] of [
      ["live", null],
      ["dead", 1000],
    ] as const) {
      await db().run(
        "INSERT INTO device (id, user_id, endpoint, p256dh, auth, last_410_at, created_at) VALUES (?, 'u1', ?, ?, ?, ?, 0)",
        id,
        `https://push.example/${id}`,
        client.publicKey,
        auth,
        gone,
      );
    }
    sent = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      sent.push(String(input instanceof Request ? input.url : input));
      return new Response(null, { status: 201 });
    });
  });
  afterEach(() => vi.restoreAllMocks());

  it("skips devices whose endpoint is gone (410) until they re-subscribe", async () => {
    const d = db();
    const out = await pushToUser(testEnv, d, "u1", msg, 2000);
    expect(out).toBe("sent");
    expect(sent).toEqual(["https://push.example/live"]);
    // Device query + one push + the device update batch, on the invocation's one meter.
    expect(d.meter.used).toBe(3);
  });

  it("a push fetch that times out is a recorded failure, not a thrown error", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(
      new DOMException("The operation timed out.", "TimeoutError"),
    );
    const out = await pushToUser(testEnv, db(), "u1", msg, 2000);
    expect(out).toBe("failed");
    const logged = await db().all<{ source: string; message: string }>(
      "SELECT source, message FROM error_log",
    );
    expect(logged).toEqual([{ source: "push.send", message: "The operation timed out." }]);
  });

  it("a user whose only devices are gone has no device", async () => {
    await db().run("DELETE FROM device WHERE id = 'live'");
    const out = await pushToUser(testEnv, db(), "u1", msg, 2000);
    expect(out).toBe("no_device");
    expect(sent).toEqual([]);
  });
});
