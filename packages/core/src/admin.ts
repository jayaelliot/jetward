/** The owner-only admin overview (GET /api/admin/overview): shared by the worker and the Admin page. */
export interface Overview {
  now: number;
  budget: {
    period: string;
    used: number;
    left: number;
    limit: number;
    pct: number;
    mode: "normal" | "lean" | "emergency";
  };
  perUser: { userId: string; firstName: string; units: number; calls: number }[];
  adsb: {
    failures: number;
    lastOkAt: number | null;
    backoffUntil: number | null;
    fallback: boolean;
    fallbackSince: number | null;
  };
  pollingPaused: boolean;
  polls: {
    id: number;
    at: number;
    flight: string | null;
    kind: string;
    units: number;
    httpStatus: number | null;
    ms: number | null;
    note: string | null;
  }[];
  failing: {
    id: string;
    key: string;
    status: string;
    failCount: number;
    lastError: string | null;
    lastPolledAt: number | null;
    nextPollAt: number | null;
  }[];
  devices: {
    id: string;
    firstName: string;
    label: string | null;
    muted: number;
    lastSeenAt: number | null;
    lastOkAt: number | null;
    last410At: number | null;
    failCount: number;
    lastError: string | null;
  }[];
  users: {
    id: string;
    firstName: string;
    email: string | null;
    role: "owner" | "member";
    lastSeenAt: number | null;
    flightCount: number;
  }[];
  errors: { id: number; at: number; source: string; message: string }[];
  notices: { id: number; at: number; summary: string; pushStatus: string | null }[];
}
