import type { Ref } from "preact";
import type { HolderModel, Value } from "../model.ts";

function ValueText({ v }: { v: Value }) {
  return (
    <>
      {v.parts.map((p, i) => (
        <span key={i}>
          {i > 0 ? " " : null}
          {p.n}
          {p.u ? <small>{p.u}</small> : null}
        </span>
      ))}
    </>
  );
}

export function HolderPage({ m, headRef }: { m: HolderModel; headRef: Ref<HTMLHeadingElement> }) {
  return (
    <section class="bk-page bk-holder" aria-labelledby="bk-holder-name">
      <div class="bk-holder__id">
        <span class="bk-disc" aria-hidden="true">
          {m.initial}
        </span>
        <div class="bk-holder__who">
          <h2 id="bk-holder-name" ref={headRef} tabIndex={-1} class="t-large">
            {m.name}
          </h2>
          {m.since ? <p class="bk-holder__since t-subhead">{m.since}</p> : null}
        </div>
      </div>
      <p class="bk-hero tnum">
        <span aria-hidden="true">
          {m.hero.value}
          <small>{m.hero.unit}</small>
        </span>
        <span class="vh">{m.heroSpoken}</span>
      </p>
      {m.heroSub ? (
        <p class="bk-hero__sub t-subhead">
          {/* Each " · " part wraps as a whole, so the Moon line never breaks mid-phrase. */}
          {m.heroSub.split(" · ").map((part, i) => (
            <span key={part}>
              {i ? " · " : ""}
              <span class="bk-hero__part">{part}</span>
            </span>
          ))}
        </p>
      ) : null}
      <dl class="bk-stats">
        {m.cells.map((c) => (
          <div key={c.label} class="bk-stat">
            <dt class="t-caps">{c.label}</dt>
            <dd>
              <span class="bk-stat__v tnum" aria-hidden="true">
                <ValueText v={c.value} />
              </span>
              {c.sub ? (
                <span class="bk-stat__sub t-foot" aria-hidden="true">
                  {c.sub}
                </span>
              ) : null}
              <span class="vh">{c.spoken}</span>
            </dd>
          </div>
        ))}
      </dl>
      {m.ident ? <p class="bk-ident t-caps tnum">{m.ident}</p> : null}
    </section>
  );
}
