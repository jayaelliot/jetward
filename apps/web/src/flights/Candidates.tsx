import { useId } from "preact/hooks";
import { candidateStatus } from "../lib/add-flight.ts";
import { dateLabel } from "../lib/format.ts";
import { Group } from "../ui/Field.tsx";
import { IconCheck } from "../ui/icons.tsx";
import { Pill } from "../ui/Pill.tsx";

export interface Candidate {
  id: string;
  label: string;
  origin: string;
  dest: string;
  depDate: string;
  dep: number | null;
  originTz: string;
  status: string;
  warnings: ("duplicate" | "past_date")[];
}

interface CandidatesProps {
  items: Candidate[];
  picked: string | null;
  onPick: (id: string) => void;
  labelledBy: string;
  disabled: boolean;
  renderTime: (c: Candidate) => string | null;
}

/**
 * The found legs as mini rows on --raised. Native radios (invisible, covering the row) give the
 * arrow keys, the single tab stop and the screen-reader semantics; the label draws the row.
 */
export function Candidates({
  items,
  picked,
  onPick,
  labelledBy,
  disabled,
  renderTime,
}: CandidatesProps) {
  const name = useId();
  return (
    <Group>
      <div
        role="radiogroup"
        aria-labelledby={labelledBy}
        aria-disabled={disabled ? "true" : undefined}
      >
        {items.map((c) => {
          const on = picked === c.id;
          const st = candidateStatus(c.status);
          const time = renderTime(c);
          return (
            <label key={c.id} class="af-cand">
              <input
                type="radio"
                class="af-cand__radio"
                name={name}
                value={c.id}
                checked={on}
                disabled={disabled}
                data-autofocus={on ? "" : undefined}
                onChange={() => onPick(c.id)}
              />
              <span class="af-cand__body">
                <span class="af-cand__meta t-foot">
                  <span>
                    {c.label} · {dateLabel(c.depDate)}
                  </span>
                  <Pill tone={st.tone} live={st.live ?? false} row>
                    {st.text}
                  </Pill>
                </span>
                <span class="af-cand__route t-title3">
                  {c.origin} <span class="af-cand__to">to</span> {c.dest}
                </span>
                {time ? <span class="af-cand__time t-subhead">Departs {time}</span> : null}
              </span>
              <span class="af-cand__check" aria-hidden="true">
                {on ? <IconCheck size={20} stroke={2.6} /> : null}
              </span>
            </label>
          );
        })}
      </div>
    </Group>
  );
}
