import type { Overview } from "@jetward/core";

export type { Overview };

export interface InviteRow {
  id: string;
  kind: "owner" | "signup" | "reinvite" | "friend";
  label: string | null;
  expiresAt: number;
  usedAt: number | null;
  usedBy: string | null;
  bindName: string | null;
  /** Sign-up invite: connects the new account and the owner as friends. */
  connect?: number;
}
