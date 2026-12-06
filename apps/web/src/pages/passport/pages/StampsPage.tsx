import { StampArt } from "../../../ui/StampArt.tsx";
import { inkOf } from "../../../ui/stamp.ts";
import { Disclosure } from "../Disclosure.tsx";
import { plural } from "../format.ts";
import { isFreshStamp } from "../fresh-stamps.ts";
import type { YearModel } from "../model.ts";
import { yearId } from "../open-state.ts";

/** Up to five stamps in the closed year row; four below 360 px (the fifth is hidden in CSS). */
const STRIP_MAX = 5;
const STRIP_NARROW = 4;

function YearStrip({ y }: { y: YearModel }) {
  const shown = y.stamps.slice(0, STRIP_MAX);
  const wideMore = y.stamps.length - STRIP_MAX;
  const narrowMore = y.stamps.length - STRIP_NARROW;
  return (
    <span class="yr__strip" aria-hidden="true">
      {shown.map((s, i) => (
        <span
          key={s.country}
          class={i >= STRIP_NARROW ? "yr__st yr__st--fifth" : "yr__st"}
          style={{ color: inkOf(s.region), "--tilt": `${s.tilt}deg` }}
        >
          <StampArt country={s.country} date={s.date} region={s.region} />
        </span>
      ))}
      {wideMore > 0 ? <span class="yr__more yr__more--wide t-foot tnum">+{wideMore}</span> : null}
      {narrowMore > 0 ? (
        <span class="yr__more yr__more--narrow t-foot tnum">+{narrowMore}</span>
      ) : null}
    </span>
  );
}

function YearHead({ y }: { y: YearModel }) {
  return (
    <span class="yr__main">
      <span class="yr__top">
        <span class="yr__year tnum">{y.year}</span>
        {y.biggest ? <span class="bk-tag t-caps">{y.biggestLabel}</span> : null}
      </span>
      <span class="yr__sub t-foot">{y.rowSub}</span>
    </span>
  );
}

function YearPanel({
  y,
  onFly,
}: {
  y: YearModel;
  onFly?: ((country: string) => void) | undefined;
}) {
  return (
    <>
      <div class="bk-stamps">
        {y.stamps.map((s, i) => (
          <figure
            key={s.country}
            class={isFreshStamp(s.country) ? "bk-stamp bk-stamp--new" : "bk-stamp"}
            style={{ color: inkOf(s.region), "--tilt": `${s.tilt}deg`, "--i": Math.min(i, 8) }}
          >
            {onFly ? (
              <button
                type="button"
                class="bk-stamp__fly"
                aria-label={`Fly to ${s.name}`}
                onClick={() => onFly(s.country)}
              >
                <StampArt country={s.country} date={s.date} region={s.region} />
              </button>
            ) : (
              <StampArt country={s.country} date={s.date} region={s.region} />
            )}
            <figcaption class="t-foot">
              {s.name}
              <span class="vh">{s.spoken}</span>
              {isFreshStamp(s.country) ? <span class="bk-stamp__new t-caps">New</span> : null}
            </figcaption>
          </figure>
        ))}
      </div>
      {y.again ? <p class="bk-visa__note t-subhead">{y.again}</p> : null}
      <p class="bk-visa__foot t-foot">
        <span aria-hidden="true">{y.foot.text}</span>
        <span class="vh">{y.foot.spoken}</span>
      </p>
    </>
  );
}

/**
 * Stamps: one card, a row per year, newest first. A year with a new country is a
 * disclosure row (the year, "3 new · 9 flights", a strip of its stamps, a chevron); a year
 * without one is a still line.
 */
export function StampsPage({
  years,
  count,
  isOpen,
  onToggle,
  onYearToggle,
  onFly,
}: {
  years: YearModel[];
  count: number;
  isOpen: (id: string) => boolean;
  onToggle: (id: string) => void;
  /** Desktop year sync: a year's row was just opened or closed. */
  onYearToggle?: ((year: number, open: boolean) => void) | undefined;
  /** Desktop: the stamps are buttons that fly the map to their country. */
  onFly?: ((country: string) => void) | undefined;
}) {
  return (
    <section class="bk-page bk-stamps-card" aria-labelledby="bk-stamps-title">
      <header class="bk-title">
        <h2 id="bk-stamps-title" class="t-large">
          Stamps
        </h2>
        <p class="bk-title__sub t-foot">{plural(count, "country", "countries")}</p>
      </header>
      <div class="bk-years">
        {years.map((y) => {
          const id = yearId(y.year);
          if (!y.stamps.length) {
            return (
              <div key={y.year} class="dsc yr yr--still">
                <div class="dsc__row dsc__row--still">
                  <span class="dsc__sum">
                    <YearHead y={y} />
                  </span>
                </div>
              </div>
            );
          }
          return (
            <Disclosure
              key={y.year}
              id={id}
              class="yr"
              label={y.rowSpoken}
              open={isOpen(id)}
              onToggle={() => {
                onToggle(id);
                onYearToggle?.(y.year, !isOpen(id));
              }}
              summary={
                <>
                  <YearHead y={y} />
                  <YearStrip y={y} />
                </>
              }
            >
              <YearPanel y={y} onFly={onFly} />
            </Disclosure>
          );
        })}
      </div>
    </section>
  );
}
