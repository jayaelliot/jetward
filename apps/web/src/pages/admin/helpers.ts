import { ApiError } from "../../data/api.ts";

export function when(t: number | null | undefined) {
  if (!t) return "never";
  return new Date(t * 1000).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function ago(t: number | null | undefined, now: number) {
  if (!t) return "never";
  const s = Math.max(0, now - t);
  if (s < 90) return "just now";
  if (s < 5400) return `${Math.round(s / 60)} min ago`;
  if (s < 129600) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

export const errText = (e: unknown) =>
  e instanceof ApiError
    ? e.offline
      ? "You're offline."
      : `Request failed (${e.code}).`
    : "Something went wrong.";
