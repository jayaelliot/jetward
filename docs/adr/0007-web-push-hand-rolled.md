# 0007: Web push: hand-rolled on WebCrypto
Status: Accepted

## Context
VAPID (RFC 8292) and aes128gcm (RFC 8291) from a Worker, with the least CPU possible (Workers Free allows 10 ms).

## Decision
Implement the sender in **`packages/push`** (~100 lines on WebCrypto), verified against the RFC 8291 test vectors. Payload is the Declarative Web Push JSON (`web_push: 8030`, iOS 18.4+) with a service-worker `push` handler as fallback for iOS 16.4 to 18.3. A 410 from the push service flags the device. Apple may send a 410 late or never, so the client re-sends its subscription on every launch.

**Fallback if CPU use turns out too high:** wrap `@block65/webcrypto-web-push` 2.0 (17 kB, MIT).

## Consequences
We own about 100 lines of crypto code, which must be tested and reviewed. No dependency churn. The Node `web-push` package is out (last published January 2024, untested on Workers).

## Alternatives
web-push-neo, @block65/webcrypto-web-push, `web-push` with nodejs_compat.
