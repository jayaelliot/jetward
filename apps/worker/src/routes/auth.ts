/** Compatibility router for callers that previously mounted all auth routes together. */
import { newApp } from "../app.ts";
import { createInvite, invites } from "./invites.ts";
import { webauthn } from "./webauthn.ts";

export { createInvite, webauthn };
export const auth = newApp();
auth.route("/", invites);
auth.route("/", webauthn);
