import type { Ref } from "preact";

export interface CoverProps {
  name: string;
  /** "No. 0XHCANXF · since 2019"; none on the empty cover. */
  line?: string | null;
  /** A button that opens the booklet; without it the cover is a still object (empty, loading). */
  onOpen?: () => void;
  class?: string;
  coverRef?: Ref<HTMLButtonElement> | undefined;
  onTransitionEnd?: ((e: TransitionEvent) => void) | undefined;
}

/**
 * The cover: a flat matte object in the cover tokens, no foil, gradient or sheen.
 * The mark is the five-arc route fan: each arc bends 14° the same way, 18° apart, so they
 * never cross.
 */
export function Cover({ name, line, onOpen, class: cls, coverRef, onTransitionEnd }: CoverProps) {
  const body = (
    <>
      <span class="pt-cover__head">
        <span class="pt-cover__title">Passport</span>
        <span class="pt-cover__sub">Jetward</span>
      </span>
      <svg class="pt-cover__mark" viewBox="28 13 156 159" aria-hidden="true" focusable="false">
        <g fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round">
          <path d="M34 166 Q101 141.5 172 151.5" />
          <path d="M34 166 Q99 115 180 101" />
          <path d="M34 166 Q83 93 161 51.5" />
          <path d="M34 166 Q58.5 81 120 17" />
          <path d="M34 166 Q31.5 93.5 63.5 28" />
        </g>
        <g fill="currentColor">
          <circle cx="34" cy="166" r="5" />
          <circle cx="172" cy="151.5" r="3" />
          <circle cx="180" cy="101" r="3" />
          <circle cx="161" cy="51.5" r="3" />
          <circle cx="120" cy="17" r="3" />
          <circle cx="63.5" cy="28" r="3" />
        </g>
      </svg>
      <span class="pt-cover__foot">
        <span class="pt-cover__holder">
          <span class="pt-cover__name">{name}</span>
          {line ? <span class="pt-cover__no">{line}</span> : null}
        </span>
        {onOpen ? (
          <span class="pt-cover__hint" aria-hidden="true">
            <span class="pt-cover__tap">Tap to open</span>
            <span class="pt-cover__click">Click to open</span>
          </span>
        ) : null}
      </span>
    </>
  );
  const classes = ["pt-cover", cls].filter(Boolean).join(" ");
  if (!onOpen) return <div class={classes}>{body}</div>;
  return (
    <button
      type="button"
      class={`${classes} pt-cover--button`}
      aria-label={`Open your passport, ${name}`}
      onClick={onOpen}
      {...(coverRef ? { ref: coverRef } : {})}
      {...(onTransitionEnd ? { onTransitionEnd } : {})}
    >
      {body}
    </button>
  );
}
