import type { InfoCard as InfoCardModel, RouteRow } from "./map-model.ts";

/** The route map's shared phone/desktop selection card. */
export function InfoCard({
  card,
  listOpen,
  rows,
  onCloseList,
  onDeselect,
  onList,
  onPickRoute,
}: {
  card: InfoCardModel | null;
  listOpen: boolean;
  rows: RouteRow[];
  onCloseList: () => void;
  onDeselect: () => void;
  onList: () => void;
  onPickRoute: (key: string) => void;
}) {
  return (
    <section class={listOpen ? "pm-card pm-card--list" : "pm-card"} aria-live="polite">
      {listOpen ? (
        <>
          <div class="pm-card__head">
            <h2 class="pm-card__title">Routes</h2>
            <button type="button" class="pm-link" onClick={onCloseList}>
              Done
            </button>
          </div>
          <ul class="pm-list">
            {rows.map((r) => (
              <li key={r.key}>
                <button type="button" class="pm-row" onClick={() => onPickRoute(r.key)}>
                  <span class="tnum">{r.label}</span>
                  <span class="pm-row__n tnum">{r.count}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : card?.kind === "airport" ? (
        <>
          <div class="pm-card__head">
            <div>
              <h2 class="pm-card__title">{card.title}</h2>
              {card.country ? <p class="t-foot pm-ink2">{card.country}</p> : null}
            </div>
            <button type="button" class="pm-x" aria-label="Deselect airport" onClick={onDeselect}>
              <CloseGlyph />
            </button>
          </div>
          {card.visits ? <p class="t-foot pm-ink2 pm-gap">{card.visits}</p> : null}
          {card.rows.length ? (
            <ul class="pm-list pm-list--short">
              {card.rows.map((r) => (
                <li key={r.key}>
                  <button type="button" class="pm-row" onClick={() => onPickRoute(r.key)}>
                    <span class="tnum">{r.label}</span>
                    <span class="pm-row__n tnum">{r.count}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      ) : card?.kind === "route" ? (
        <>
          <div class="pm-card__head">
            <h2 class="pm-card__title tnum">{card.title}</h2>
            <button type="button" class="pm-x" aria-label="Deselect route" onClick={onDeselect}>
              <CloseGlyph />
            </button>
          </div>
          {card.lines.map((line) => (
            <p key={line} class="t-foot pm-ink2">
              {line}
            </p>
          ))}
        </>
      ) : card ? (
        <>
          <h2 class="pm-card__title">{card.title}</h2>
          {card.empty ? (
            <p class="t-foot pm-ink2">Routes appear after your first landing.</p>
          ) : (
            <>
              <p class="t-foot pm-ink2">{card.foot}</p>
              <div class="pm-card__foot">
                <p class="t-foot pm-ink2">{card.hint}</p>
                <button type="button" class="pm-link" onClick={onList}>
                  List routes
                </button>
              </div>
            </>
          )}
        </>
      ) : (
        <h2 class="pm-card__title">Loading routes…</h2>
      )}
    </section>
  );
}

function CloseGlyph() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </svg>
  );
}
