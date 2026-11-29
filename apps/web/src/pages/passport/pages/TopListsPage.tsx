import type { PassportSelection } from "../../../map/passport-layers.ts";
import { Disclosure } from "../Disclosure.tsx";
import type { RankRow, TopList } from "../model.ts";

/**
 * Desktop only: a routes or airports row previews its selection on the map while the
 * pointer or focus is on it, and a click or Enter pins it. A preview never opens the card.
 */
export interface RankInteraction {
  /** The selection a row stands for; null when the row is inert (airlines, aircraft, tails, Visa view). */
  target: (listId: string, rowKey: string) => PassportSelection;
  /** A preview (a selection) or its end (null). */
  onPreview: (sel: PassportSelection) => void;
  onPin: (sel: Exclude<PassportSelection, null>) => void;
}

function RankList({
  listId,
  rows,
  wide,
  interaction,
}: {
  listId: string;
  rows: RankRow[];
  wide?: boolean;
  interaction?: RankInteraction | undefined;
}) {
  return (
    <ol class={wide ? "bk-rank bk-rank--wide" : "bk-rank"}>
      {rows.map((r) => {
        const inner = (
          <>
            <span class="bk-rank__label" aria-hidden="true">
              <span class="bk-rank__name">{r.label}</span>
              {r.note ? <span class="bk-rank__note t-foot">{r.note}</span> : null}
            </span>
            <span class="bk-rank__bar" aria-hidden="true">
              <i style={{ width: `${Math.max(4, r.pct)}%` }} />
            </span>
            <span class="bk-rank__n tnum" aria-hidden="true">
              {r.count}
            </span>
            <span class="vh">{r.spoken}</span>
          </>
        );
        const sel = interaction?.target(listId, r.key) ?? null;
        if (!interaction || !sel) {
          return (
            <li key={r.key} class="bk-rank__row">
              {inner}
            </li>
          );
        }
        return (
          <li key={r.key} class="bk-rank__item">
            <button
              type="button"
              class="bk-rank__row bk-rank__row--btn"
              onPointerEnter={() => interaction.onPreview(sel)}
              onPointerLeave={() => interaction.onPreview(null)}
              onFocus={() => interaction.onPreview(sel)}
              onBlur={() => interaction.onPreview(null)}
              onClick={() => interaction.onPin(sel)}
            >
              {inner}
            </button>
          </li>
        );
      })}
    </ol>
  );
}

export function TopListsPage({
  lists,
  isOpen,
  onToggle,
  interaction,
}: {
  lists: TopList[];
  isOpen: (id: string) => boolean;
  onToggle: (id: string) => void;
  interaction?: RankInteraction | undefined;
}) {
  return (
    <section class="bk-page bk-top" aria-labelledby="bk-top-title">
      <header class="bk-title">
        <h2 id="bk-top-title" class="t-large">
          Top lists
        </h2>
      </header>
      <div class="bk-years">
        {lists.map((l) => (
          <Disclosure
            key={l.id}
            id={l.id}
            label={`${l.title}, first: ${l.teaserSpoken}`}
            open={isOpen(l.id)}
            onToggle={() => onToggle(l.id)}
            summary={
              <span class="dsc__main">
                <span class="dsc__title">{l.title}</span>
                <span class="dsc__teaser t-foot">{l.teaser}</span>
              </span>
            }
          >
            <RankList listId={l.id} rows={l.rows} wide={l.wide} interaction={interaction} />
          </Disclosure>
        ))}
      </div>
    </section>
  );
}
