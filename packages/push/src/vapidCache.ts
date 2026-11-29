import { type VapidKeys, vapidAuthorization } from "./vapid.ts";

/**
 * Caches one VAPID Authorization header per push-service origin. The JWT is valid 12 h
 * and reused until 1 h before expiry, so a fan-out to several devices on the same push service
 * signs once. Lives as long as the isolate; nothing is persisted.
 */
export class VapidSigner {
  private cache = new Map<string, { header: string; exp: number }>();
  constructor(
    private readonly keys: VapidKeys,
    private readonly subject: string,
    private readonly ttlSeconds = 12 * 3600,
  ) {}

  async authorization(endpoint: string, nowSeconds: number): Promise<string> {
    const origin = new URL(endpoint).origin;
    const hit = this.cache.get(origin);
    if (hit && hit.exp - nowSeconds > 3600) return hit.header;
    const header = await vapidAuthorization({
      endpoint,
      subject: this.subject,
      keys: this.keys,
      nowSeconds,
      ttlSeconds: this.ttlSeconds,
    });
    this.cache.set(origin, { header, exp: nowSeconds + this.ttlSeconds });
    return header;
  }
}
