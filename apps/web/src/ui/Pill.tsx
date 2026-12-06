import type { ComponentChildren } from "preact";
import { IconCircleX, IconTriangleAlert } from "./icons.tsx";
import "./Pill.css";

export type PillTone = "ok" | "warn" | "bad" | "neutral";

export interface PillProps {
  tone: PillTone;
  /** The words are always present: "On time", "25 min late", "Cancelled", "No status yet". */
  children: ComponentChildren;
  /** Inside flight rows: 12 pt, padding 2 8. */
  row?: boolean;
  /** The flight is under way: the dot turns --live and pulses. */
  live?: boolean;
  /** Mark: a 7 px dot by default, the circle-x for bad, or a warning triangle. */
  mark?: "dot" | "x" | "alert";
  class?: string;
}

/** Status pill. Never accent-coloured, never colour alone. */
export function Pill({
  tone,
  children,
  row = false,
  live = false,
  mark,
  class: className,
}: PillProps) {
  const m = mark ?? (tone === "bad" ? "x" : "dot");
  const cls = ["ui-pill", `ui-pill--${tone}`];
  if (row) cls.push("ui-pill--row");
  if (live && m === "dot") cls.push("ui-pill--live");
  if (className) cls.push(className);
  return (
    <span class={cls.join(" ")}>
      {m === "dot" ? <span class="ui-pill__dot" aria-hidden="true" /> : null}
      {m === "x" ? <IconCircleX size={12} stroke={2.2} class="ui-pill__icon" /> : null}
      {m === "alert" ? <IconTriangleAlert size={12} stroke={2.2} class="ui-pill__icon" /> : null}
      <span>{children}</span>
    </span>
  );
}
