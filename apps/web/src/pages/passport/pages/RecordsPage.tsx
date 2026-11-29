import { Disclosure } from "../Disclosure.tsx";
import type { PassportModel } from "../model.ts";
import { recordId } from "../open-state.ts";

export function RecordsPage({
  m,
  isOpen,
  onToggle,
}: {
  m: PassportModel["records"];
  isOpen: (id: string) => boolean;
  onToggle: (id: string) => void;
}) {
  return (
    <section class="bk-page bk-records" aria-labelledby="bk-records-title">
      <header class="bk-title">
        <h2 id="bk-records-title" class="t-large">
          {m.title}
        </h2>
        <p class="bk-title__sub t-foot">{m.sub}</p>
      </header>
      <div class="bk-years">
        {m.groups.map((group) => {
          const id = recordId(group.title);
          return (
            <Disclosure
              key={group.title}
              id={id}
              label={`${group.title}, ${group.teaserSpoken}`}
              open={isOpen(id)}
              onToggle={() => onToggle(id)}
              summary={
                <span class="dsc__main">
                  <span class="dsc__title">{group.title}</span>
                  <span class="dsc__teaser t-foot">{group.teaser}</span>
                </span>
              }
            >
              <dl class="bk-facts">
                {group.rows.map((row) => (
                  <div class="bk-fact" key={row.label}>
                    <dt class="bk-fact__label t-subhead">{row.label}</dt>
                    <dd class="bk-fact__value">
                      <span aria-hidden="true">{row.value}</span>
                      {row.note ? (
                        <span class="bk-fact__note t-foot" aria-hidden="true">
                          {row.note}
                        </span>
                      ) : null}
                      <span class="vh">{row.spoken}</span>
                    </dd>
                  </div>
                ))}
              </dl>
            </Disclosure>
          );
        })}
      </div>
    </section>
  );
}
