// Prints a new VAPID key pair for web push (RFC 8292), made with the same code the Worker uses.
//
//   pnpm vapid:keys          (from the repo root)
//
// The PUBLIC key goes in your wrangler config (vars.VAPID_PUBLIC_KEY). The PRIVATE key is a secret:
// store it with `wrangler secret put VAPID_PRIVATE_KEY` and nowhere else. Changing the pair later
// means every device has to turn notifications on again.
import { generateVapidKeys } from "../src/vapid.ts";

const keys = await generateVapidKeys();
console.log(`VAPID_PUBLIC_KEY=${keys.publicKey}`);
console.log(`VAPID_PRIVATE_KEY=${keys.privateKey}`);
