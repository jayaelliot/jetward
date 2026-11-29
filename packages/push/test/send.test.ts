import { afterEach, describe, expect, it, vi } from "vitest";
import { sendPush } from "../src/send.ts";
import { generateVapidKeys } from "../src/vapid.ts";

describe("sendPush", () => {
  afterEach(() => vi.restoreAllMocks());

  it("gives the push-service fetch an abort signal so a hung service can't stall a tick", async () => {
    const vapid = await generateVapidKeys();
    const sub = await generateVapidKeys(); // any P-256 public key works as a subscription key
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(null, { status: 201 }));
    const res = await sendPush({
      subscription: {
        endpoint: "https://push.example/x",
        keys: { p256dh: sub.publicKey, auth: "AAAAAAAAAAAAAAAAAAAAAA" },
      },
      payload: "{}",
      vapid,
      subject: "https://example.com",
      ttl: 60,
    });
    expect(res).toEqual({ ok: true, status: 201 });
    const init = fetchMock.mock.calls[0]?.[1];
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });
});
