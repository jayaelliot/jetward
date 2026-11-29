import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { navigate } from "../lib/router.ts";
import { IconChevronLeft } from "../ui/icons.tsx";
import "../ui/Disc.css";
import "./Page.css";

export interface PageProps {
  title: string;
  /** Pushed pages (Data sources, Admin) show a Back circle: history back, else `fallback`. */
  back?: { label: string; fallback: string } | undefined;
  /** Wider than the 680 px reading column (Admin's tables). */
  wide?: boolean;
  /**
   * The content names the page itself (the passport cover): the title stays for screen readers
   * and the tab title but isn't drawn, and the bar never collapses.
   */
  titleHidden?: boolean;
  children: ComponentChildren;
}

/**
 * A tab page on --canvas, without the map: a large title that collapses into a
 * centred 17 pt title on a canvas bar with a hairline once it has scrolled away, then the content
 * in a centred column (680 px on wide screens). Lives inside `AppFrame chrome="page"`, so
 * the tab bar floats above it; the bottom padding clears it.
 */
export function Page({ title, back, wide = false, titleHidden = false, children }: PageProps) {
  const bar = useRef<HTMLElement>(null);
  const head = useRef<HTMLHeadingElement>(null);
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    const el = bar.current?.parentElement;
    if (!el || titleHidden) return;
    const update = () => {
      const h = head.current;
      const b = bar.current;
      if (!h || !b) return;
      setCollapsed(h.getBoundingClientRect().bottom <= b.getBoundingClientRect().bottom + 2);
    };
    update();
    el.addEventListener("scroll", update, { passive: true });
    return () => el.removeEventListener("scroll", update);
  }, [titleHidden]);

  // A page that names itself and has no Back circle needs no bar row. What stays is the
  // status-bar strip and a 16 px fade under it (no layout space), so cards scroll away softly.
  const strip = titleHidden && !back;

  return (
    <main class={wide ? "pg pg--wide" : "pg"}>
      <header
        ref={bar}
        class={strip ? "pg-bar pg-bar--strip" : collapsed ? "pg-bar pg-bar--collapsed" : "pg-bar"}
        {...(strip ? { "aria-hidden": true } : {})}
      >
        {strip ? null : (
          <div class="pg-col pg-bar__row">
            <div class="pg-bar__lead">
              {back ? (
                <button
                  type="button"
                  class="pg-back"
                  aria-label={back.label}
                  onClick={() => navigate(back.fallback)}
                >
                  <span class="ui-disc pg-back__disc">
                    <IconChevronLeft size={20} stroke={2} />
                  </span>
                </button>
              ) : null}
            </div>
            <p class="pg-bar__title t-headline" aria-hidden="true">
              {title}
            </p>
            <div class="pg-bar__lead" />
          </div>
        )}
      </header>
      <div class="pg-col pg-body">
        <h1 ref={head} class={titleHidden ? "vh" : "pg-title t-large"}>
          {title}
        </h1>
        {children}
      </div>
    </main>
  );
}
