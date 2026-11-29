/**
 * One subrequest budget per Worker invocation. On Workers Free "a subrequest is any request a
 * Worker makes using the Fetch API or to Cloudflare services like R2, KV, or D1", 50 per
 * invocation (https://developers.cloudflare.com/workers/platform/limits/, read 2026-11-08); D1
 * separately allows 50 queries per invocation, a `db.batch()` counting as one
 * (https://developers.cloudflare.com/d1/platform/limits/, read 2026-11-08). So D1 calls and
 * external fetches share one count here: every `Db` call (`first`/`all`/`run`/`batch`) is 1,
 * every external fetch (provider, adsb.lol, web push) is 1.
 *
 * The ceiling stays under 50 with a margin for what we can't see (a redirect hop counts as a
 * subrequest too). Callers plan with `free()`: work they must still do later is put on `hold()`
 * first, optional work starts only when its worst case fits, and the rest waits for the next
 * invocation.
 */
export const SUBREQUEST_CEILING = 45;

export class Meter {
  /** Subrequests made so far in this invocation. */
  used = 0;
  /** Promised to later, mandatory calls (`hold`); not available to optional work. */
  held = 0;
  constructor(readonly ceiling = SUBREQUEST_CEILING) {}

  /** What optional work may still spend without eating into held calls. */
  free(): number {
    return this.ceiling - this.used - this.held;
  }

  fits(n: number): boolean {
    return this.free() >= n;
  }

  /** Counts subrequests that were (or are about to be) made. */
  spend(n = 1): void {
    this.used += n;
  }

  /** Keeps `n` for later mandatory calls. */
  hold(n: number): void {
    this.held += n;
  }

  /** Gives back what `hold` kept, right before the held calls run. */
  release(n: number): void {
    this.held = Math.max(0, this.held - n);
  }
}
