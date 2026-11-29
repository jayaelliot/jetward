import type { PassportData } from "@jetward/core";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { onSignOut } from "../../data/sign-out.ts";
import { prefersReducedMotion } from "../../ui/layer.ts";
import { Cover } from "./Cover.tsx";
import type { PassportModel } from "./model.ts";
import { HolderPage } from "./pages/HolderPage.tsx";
import { RecordsPage } from "./pages/RecordsPage.tsx";
import { RoutesPage } from "./pages/RoutesPage.tsx";
import { StampsPage } from "./pages/StampsPage.tsx";
import { type RankInteraction, TopListsPage } from "./pages/TopListsPage.tsx";
import { WhereCard, type WhereRowData } from "./pages/WhereCard.tsx";
import { useOpenState } from "./useOpenState.ts";

// ---- Booklet ---------------------------------------------------------------------------------

type Phase = "closed" | "opening" | "open" | "closing";

/** Open or closed survives tab switches within a session; a fresh launch starts at the cover. */
let wasOpen = false;

export const getBookletWasOpen = () => wasOpen;
/** Tests only; the component sets it directly. */
export const setBookletWasOpen = (v: boolean) => {
  wasOpen = v;
};
/** Sign-out or account switch: the next account starts at the cover. */
export function resetBooklet() {
  wasOpen = false;
}
onSignOut(resetBooklet);

/** Two frames: the first paints the start state, so the transition has something to run from. */
const nextFrame = (fn: () => void) => requestAnimationFrame(() => requestAnimationFrame(fn));

export interface BookletProps {
  model: PassportModel;
  data: PassportData;
  /** Shown after the last page, above "Close passport"; never on the closed cover. */
  footer?: ComponentChildren;
  /** The signed-in user: scopes which rows are open. */
  userId?: string | null;
  /** The "Where can I go" row between Stamps and Records; nothing when null or missing. */
  where?: WhereRowData | null;
  /** Part B: opens the full-screen route map. Without it the map is not a button. */
  onExpandRoutes?: () => void;
  /** Desktop Passport moves the route map and visa card onto the shared stage. */
  desktop?: boolean;
  /** Desktop: a year row in Stamps was opened or closed (year sync). */
  onYearToggle?: (year: number, open: boolean) => void;
  /** Desktop: a stamp was clicked, fly the map to its country. */
  onFlyTo?: (country: string) => void;
  /** Desktop: hover preview and pin for the routes and airports rows. */
  rankInteraction?: RankInteraction;
}

/**
 * The booklet: the closed cover opens on a tap. The cover swings
 * open on its spine (rotateY to −165°, 560 ms --ease-drawer, hidden past 90°), revealing the
 * holder page under it; the later pages rise in behind, and the first stamps ink in. "Close
 * passport" at the end (or Escape) swings it shut again. Reduce Motion: a 200 ms cross-fade.
 */
export function Booklet({
  model,
  data,
  footer,
  userId = null,
  where,
  onExpandRoutes,
  desktop = false,
  onYearToggle,
  onFlyTo,
  rankInteraction,
}: BookletProps) {
  const [phase, setPhase] = useState<Phase>(wasOpen ? "open" : "closed");
  const [turned, setTurned] = useState(false);
  const [fresh, setFresh] = useState(false);
  const cover = useRef<HTMLButtonElement>(null);
  const head = useRef<HTMLHeadingElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const settle = useRef<number | undefined>(undefined);
  // Stamps ink in with a delay right after the cover opens; once `settled` they ink at once.
  const [settled, setSettled] = useState(wasOpen);
  const inkTimer = useRef<number | undefined>(undefined);

  // Which rows are open: stored per user; a year with a fresh stamp always opens.
  const { isOpen, toggle } = useOpenState(userId, model);

  const finish = (to: "open" | "closed") => {
    window.clearTimeout(settle.current);
    setPhase(to);
    setTurned(false);
    if (to === "open") head.current?.focus({ preventScroll: true });
    else nextFrame(() => cover.current?.focus({ preventScroll: true }));
  };

  function open() {
    wasOpen = true;
    setFresh(true);
    setSettled(false);
    window.clearTimeout(inkTimer.current);
    inkTimer.current = window.setTimeout(() => setSettled(true), 2400);
    if (prefersReducedMotion()) {
      setPhase("open");
      nextFrame(() => head.current?.focus({ preventScroll: true }));
      return;
    }
    setPhase("opening");
    nextFrame(() => setTurned(true));
    settle.current = window.setTimeout(() => finish("open"), 760);
  }

  function close() {
    wasOpen = false;
    root.current?.closest(".pg")?.scrollTo({ top: 0 });
    if (prefersReducedMotion()) {
      setPhase("closed");
      nextFrame(() => cover.current?.focus({ preventScroll: true }));
      return;
    }
    setTurned(true);
    setPhase("closing");
    nextFrame(() => setTurned(false));
    settle.current = window.setTimeout(() => finish("closed"), 760);
  }

  const onCoverEnd = (e: TransitionEvent) => {
    if (e.target !== e.currentTarget || e.propertyName !== "transform") return;
    if (phase === "opening") finish("open");
    else if (phase === "closing") finish("closed");
  };

  useEffect(() => {
    if (phase !== "open") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });

  useEffect(
    () => () => {
      window.clearTimeout(settle.current);
      window.clearTimeout(inkTimer.current);
    },
    [],
  );

  const coverCls = [
    phase === "closed" ? null : "pt-cover--over",
    turned ? "pt-cover--turned" : null,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      ref={root}
      class={`bk bk--${phase}${fresh ? " bk--fresh" : ""}${settled ? " bk--settled" : ""}`}
    >
      {phase !== "open" ? (
        <Cover
          name={model.cover.name}
          line={model.cover.line}
          onOpen={phase === "closed" ? open : () => {}}
          class={coverCls}
          coverRef={cover}
          onTransitionEnd={onCoverEnd}
        />
      ) : null}
      {phase !== "closed" ? (
        <div class="bk-pages" inert={phase === "closing"}>
          <HolderPage m={model.holder} headRef={head} />
          {!desktop ? <RoutesPage m={model.routes} data={data} onExpand={onExpandRoutes} /> : null}
          {model.years.length ? (
            <StampsPage
              years={model.years}
              count={model.years.reduce((n, y) => n + y.stamps.length, 0)}
              isOpen={isOpen}
              onToggle={toggle}
              onYearToggle={desktop ? onYearToggle : undefined}
              onFly={desktop ? onFlyTo : undefined}
            />
          ) : null}
          {!desktop && where ? <WhereCard row={where} /> : null}
          {model.records.groups.length ? (
            <RecordsPage m={model.records} isOpen={isOpen} onToggle={toggle} />
          ) : null}
          {model.topLists.length ? (
            <TopListsPage
              lists={model.topLists}
              isOpen={isOpen}
              onToggle={toggle}
              interaction={desktop ? rankInteraction : undefined}
            />
          ) : null}
          {footer}
          <button type="button" class="bk-close ui-btn ui-btn--plain" onClick={close}>
            Close passport
          </button>
        </div>
      ) : null}
    </div>
  );
}
