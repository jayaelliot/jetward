import type { Me } from "../../data/auth.ts";

/** The round initial that stands for you: on the Settings profile card and the Account page. */
export function ProfileDisc({ me, size }: { me: Me | null; size: "md" | "lg" }) {
  return (
    <span class={`st-disc st-disc--${size}`} aria-hidden="true">
      {me ? me.firstName.trim().charAt(0).toUpperCase() || "?" : ""}
    </span>
  );
}
