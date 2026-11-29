import type { Connection } from "@jetward/core";
import { Pill } from "../ui/Pill.tsx";
import { connectionPill, connectionSpoken, connectionWords } from "./connections.ts";
import "./ConnectionStrip.css";

export interface ConnectionStripProps {
  connection: Connection;
}

/**
 * The connection between two of one person's legs: the time on the
 * ground on the left, a word on the right when it is Missed, Risky, Tight, Long or at another
 * airport. No link. The number is set in 600 weight; the accessible name carries the word.
 */
export function ConnectionStrip({ connection }: ConnectionStripProps) {
  const words = connectionWords(connection);
  const pill = connectionPill(connection);
  return (
    <p class="fl-conn t-subhead">
      <span class="vh">{connectionSpoken(connection)}</span>
      <span class="fl-conn__text" aria-hidden="true">
        {words.before}
        <b class="fl-conn__time">{words.strong}</b>
        {words.after}
      </span>
      {pill ? (
        <span class="fl-conn__pill" aria-hidden="true">
          <Pill tone={pill.tone} row>
            {pill.text}
          </Pill>
        </span>
      ) : null}
    </p>
  );
}
