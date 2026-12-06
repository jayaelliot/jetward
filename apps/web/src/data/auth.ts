import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
import { api } from "./api.ts";
import { clearAll } from "./db.ts";
import { resetPassports } from "./passports.ts";
import { runSignOutResets } from "./sign-out.ts";
import { setState } from "./store.ts";
import { confirmUser } from "./sync.ts";

/** Passkey client (ADR 0006) on @simplewebauthn/browser. */
export interface Me {
  id: string;
  firstName: string;
  /** Null until the account has one; stale cached copies from before accounts had an email lack it. */
  email: string | null;
  role: "owner" | "member";
  homeTz: string | null;
  settings: Record<string, unknown>;
  passkeys: { id: string; label: string | null; createdAt: number; lastUsedAt: number | null }[];
  suggestSecondPasskey: boolean;
  /** ISO alpha-2, first first. Missing on stale cached copies and older servers. */
  passports?: string[];
}

let meRequest: Promise<Me> | null = null;

export function getMe(): Promise<Me> {
  if (meRequest) return meRequest;
  const request = api<Me>("/api/me");
  meRequest = request;
  void request.then(
    () => {
      if (meRequest === request) meRequest = null;
    },
    () => {
      if (meRequest === request) meRequest = null;
    },
  );
  return request;
}

export async function inviteInfo(token: string) {
  return api<{
    valid: boolean;
    kind?: string;
    firstName?: string;
    /** Friend invites: how the signed-in viewer stands with the inviter. */
    state?: "ready" | "own" | "connected";
  }>(`/api/invite/${encodeURIComponent(token)}`);
}

/** Claims an invite (or, signed in and without a token, adds a passkey to the account). */
export async function registerPasskey(opts: {
  inviteToken?: string;
  firstName?: string;
  /** Required with a first name (a new account); a re-invite or an added passkey sends none. */
  email?: string;
  label?: string;
}): Promise<{ connectedWith: string | null }> {
  const o = await api<{
    challengeId: string;
    options: Parameters<typeof startRegistration>[0]["optionsJSON"];
  }>("/api/auth/register/options", {
    body: { inviteToken: opts.inviteToken, firstName: opts.firstName, email: opts.email },
  });
  const response = await startRegistration({ optionsJSON: o.options });
  const done = await api<{ ok: true; connectedWith?: string }>("/api/auth/register/verify", {
    body: {
      challengeId: o.challengeId,
      response,
      firstName: opts.firstName,
      email: opts.email,
      label: opts.label,
    },
  });
  // Claiming an invite may sign in another account than the one this device last used.
  if (opts.inviteToken) await adoptSession();
  setState({ auth: "signed_in" });
  // The inviter's first name when "Connect us as friends" was ticked.
  return { connectedWith: done.connectedWith ?? null };
}

export async function signIn() {
  const o = await api<{
    challengeId: string;
    options: Parameters<typeof startAuthentication>[0]["optionsJSON"];
  }>("/api/auth/login/options", { body: {} });
  const response = await startAuthentication({ optionsJSON: o.options });
  await api("/api/auth/login/verify", { body: { challengeId: o.challengeId, response } });
  await adoptSession();
  setState({ auth: "signed_in" });
}

/**
 * After a sign-in or invite claim: keep the on-device store only if it belongs to this account
 * (its queued edits survive a re-sign-in); another account's data is wiped. If the
 * check fails, wipe anyway: the next sync binds the store to whoever the server says.
 */
async function adoptSession() {
  try {
    await confirmUser();
  } catch {
    await clearAll();
    setState({ flights: [], alerts: [], lastSyncAt: null, pending: 0 });
  }
}

export async function signOut() {
  await api("/api/auth/logout", { body: {} }).catch(() => {});
  await clearAll();
  resetPassports();
  runSignOutResets();
  setState({ auth: "signed_out", flights: [], alerts: [], lastSyncAt: null });
}
