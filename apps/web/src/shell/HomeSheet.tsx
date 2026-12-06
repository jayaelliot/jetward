import type { ComponentChildren, TargetedPointerEvent } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { setStageFrame } from "../map/stage.ts";
import { prefersReducedMotion } from "../ui/layer.ts";
import {
  claimGesture,
  creditHidden,
  type DetentName,
  detentList,
  detentNames,
  detentY,
  replayStep,
  type SheetMetrics,
  type SheetMode,
  shouldDismissDetail,
  tabClearance,
  toggled,
  type Zone,
} from "./home-detents.ts";
import {
  animateSpring,
  pickDetent,
  releaseVelocity,
  rubber,
  type Sample,
} from "./sheet-physics.ts";
import { panelWidth, useViewport } from "./viewport.ts";
import "../ui/Disc.css";
import "./HomeSheet.css";

export interface HomeSheetProps {
  /** "home": the list, low at 60 %. "detail": a flight, low at 28 %, drag down to go back. */
  mode: SheetMode;
  /** Accessible name of the sheet region ("Flights", "KL 897"). */
  label: string;
  /** The large title ("Flights"); none on the detail, where the pass head leads. */
  title?: ComponentChildren;
  /** Leading header control before the title (the alert log's Back). */
  titleLead?: ComponentChildren;
  /** Trailing header control (the alert-log bell). */
  headerAction?: ComponentChildren;
  /** A whole header row in place of the title (the wide detail's Back and More). */
  header?: ComponentChildren;
  /** The grabber's name, e.g. "Expand or collapse the flights list". */
  grabLabel: string;
  /**
   * Selector for the content that must show at the low detent (the first row, or the empty
   * state). The first match's bottom, plus the tab-bar clearance, sets how high the low detent
   * has to sit on short screens. Home only.
   */
  peek?: string;
  /** Detail: a drag down past the low detent, a flick down, or Escape goes back. */
  onDismiss?: () => void;
  /**
   * The Flights sheet (list or a flight): it can rest tucked low to show the map, and
   * dragging down no longer leaves a flight (Back and Escape still do).
   */
  lowerable?: boolean;
  /** Which content is showing; each keeps its own scroll position. */
  contentKey: string;
  children: ComponentChildren;
}

interface Gesture {
  id: number;
  zone: Zone;
  x0: number;
  y0: number;
  /** Sheet y at pointer-down: tracking keeps this grab offset (1:1). */
  startY: number;
  startDetent: DetentName;
  active: boolean;
  /** Pointer-down stopped a running spring; resume it if the gesture comes to nothing. */
  interrupted: boolean;
  samples: Sample[];
  el: HTMLElement;
}

/*
 * Kept across visits (home → detail → home, or a tab page and back): the detent home was left
 * at, and each content's scroll position. The detail always opens at its low detent.
 */
let homeDetent: DetentName = "low";
const scrolls = new Map<string, number>();
/** Where the last sheet stood, so a remounted sheet carries on from there instead of jumping. */
let lastY: number | null = null;
/** The mounted sheet's handler for requestSheetDetent (set by HomeSheet, null with no sheet). */
let sheetRequest: ((name: "replay" | null, after?: () => void) => void) | null = null;

/**
 * A flight's replay asks the detail sheet to make room for the map: "replay" springs it to its
 * replay detent (top at half the frame), null springs it back to where it was, unless the user
 * has dragged it since. `after` runs once the sheet has settled (not at all in the wide layout,
 * where the map is already beside the sheet, or if the sheet is stopped on the way).
 */
export function requestSheetDetent(name: "replay" | null, after?: () => void) {
  sheetRequest?.(name, after);
}

/**
 * The inset sheet over the map: the flights list and each flight's detail in
 * one surface. Two detents per mode, physical drag with the finger's velocity, rubber band
 * past the ends, interruptible springs; a mode change springs to the other mode's detent from
 * wherever the sheet is. In the wide layout it is a fixed left panel. It reports where it sits to
 * the map stage, so the camera frames the routes above it, and sets `--sheet-top` on the sheet
 * (HomeSheet.css sizes the sheet's body from it).
 */
export function HomeSheet({
  mode,
  label,
  title,
  titleLead,
  headerAction,
  header,
  grabLabel,
  peek,
  onDismiss,
  lowerable = false,
  contentKey,
  children,
}: HomeSheetProps) {
  const vp = useViewport();
  const wide = vp.wide;
  const [peekPx, setPeekPx] = useState<number | undefined>(undefined);
  const [minPx, setMinPx] = useState<number | undefined>(undefined);
  const metrics: SheetMetrics = {
    height: vp.height,
    safeTop: vp.safeTop,
    peek: mode === "home" ? peekPx : undefined,
    minShow: mode === "home" ? minPx : undefined,
  };
  const lowerableRef = useRef(lowerable);
  lowerableRef.current = lowerable;
  const metricsRef = useRef({ ...metrics, safeBottom: vp.safeBottom });
  metricsRef.current = { ...metrics, safeBottom: vp.safeBottom };
  const wideRef = useRef(wide);
  wideRef.current = wide;
  const panelRef = useRef(panelWidth(vp.width));
  panelRef.current = panelWidth(vp.width);
  const modeRef = useRef(mode);
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;
  const keyRef = useRef(contentKey);

  const initial: DetentName = mode === "home" ? homeDetent : "low";
  const sheetRef = useRef<HTMLElement>(null);
  const frameRef = useRef<HTMLElement | null>(null);
  const frameLookupDone = useRef(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [detent, setDetent] = useState<DetentName>(initial);
  const [settled, setSettled] = useState(true);
  const detentRef = useRef<DetentName>(initial);
  const yRef = useRef(detentY(initial, metrics, mode));
  const cancelRef = useRef<(() => void) | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const swallowClick = useRef(false);
  const mounted = useRef(false);
  const returnTo = useRef<DetentName | null>(null);
  const requestRef = useRef<(name: "replay" | null, after?: () => void) => void>(() => {});

  const low = (m = metricsRef.current) => detentY("low", m, modeRef.current);

  function frameEl(): HTMLElement | null {
    if (!frameLookupDone.current) {
      frameRef.current = (sheetRef.current?.closest(".sh-frame") as HTMLElement | null) ?? null;
      frameLookupDone.current = true;
    }
    return frameRef.current;
  }

  function apply(y: number) {
    yRef.current = y;
    lastY = y;
    const el = sheetRef.current;
    if (el) {
      el.style.transform = `translate3d(0, ${y.toFixed(2)}px, 0)`;
      el.style.setProperty("--sheet-top", `${y.toFixed(2)}px`);
    }
    const frame = frameEl();
    if (frame) {
      frame.classList.toggle("sh-frame--sheet-tall", creditHidden(y, metricsRef.current.height));
    }
  }

  function report(state: DetentName | "moving") {
    const m = metricsRef.current;
    // Lowered or at the replay detent, the map is framed in the space the sheet leaves free,
    // like at the low detent.
    const freeMap = (state === "min" || state === "replay") && !wideRef.current;
    setStageFrame({
      safeTop: m.safeTop,
      sheetTop: freeMap ? detentY(state, m, modeRef.current) : low(m),
      settled: wideRef.current || state === "min" || state === "replay" ? "low" : state,
      wide: wideRef.current,
      panelWidth: panelRef.current,
    });
  }

  function settle(name: DetentName, v = 0, after?: () => void) {
    cancelRef.current?.();
    cancelRef.current = null;
    detentRef.current = name;
    if (modeRef.current === "home") homeDetent = name;
    setDetent(name);
    setSettled(false);
    if (name !== "high" && name !== "replay" && bodyRef.current) bodyRef.current.scrollTop = 0;
    const target = detentY(name, metricsRef.current, modeRef.current);
    const done = () => {
      cancelRef.current = null;
      setSettled(true);
      report(name);
      after?.();
    };
    report("moving");
    if (prefersReducedMotion()) {
      apply(target);
      done();
      return;
    }
    cancelRef.current = animateSpring({ y: yRef.current, v }, target, apply, done);
  }

  // A replay asks for room (requestSheetDetent): the detail sheet springs to its replay detent and
  // back to the detent it left. A finger on the sheet, the list and the wide panel are left alone.
  requestRef.current = (name, after) => {
    if (wideRef.current || modeRef.current !== "detail" || gesture.current?.active) return;
    const step = replayStep(name, detentRef.current, returnTo.current);
    returnTo.current = step.returnTo;
    if (step.goto) settle(step.goto, 0, name ? after : undefined);
    else if (name && detentRef.current === "replay" && !cancelRef.current) after?.();
  };
  useLayoutEffect(() => {
    const mine = (name: "replay" | null, after?: () => void) => requestRef.current(name, after);
    sheetRequest = mine;
    return () => {
      if (sheetRequest === mine) sheetRequest = null;
    };
  }, []);

  // Place the sheet before the first paint, and again after any resize: by detent name.
  // A sheet that replaces another (a tab page and back) springs on from where that one stood.
  useLayoutEffect(() => {
    cancelRef.current?.();
    cancelRef.current = null;
    if (wide) {
      const el = sheetRef.current;
      if (el) el.style.transform = "";
      frameEl()?.classList.remove("sh-frame--sheet-tall");
      setSettled(true);
      report("low");
      return;
    }
    if (!mounted.current && lastY != null && !prefersReducedMotion()) {
      const target = detentY(detentRef.current, metricsRef.current, modeRef.current);
      if (Math.abs(lastY - target) > 1) {
        apply(lastY);
        settle(detentRef.current);
        return;
      }
    }
    apply(detentY(detentRef.current, metrics, mode));
    setSettled(true);
    report(detentRef.current);
  }, [wide, vp.height, vp.safeTop, vp.width]);

  // List ↔ detail: spring to the other mode's detent from wherever the sheet is. Going
  // back, the list returns to the detent it was left at.
  useLayoutEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      return;
    }
    if (modeRef.current === mode) return;
    modeRef.current = mode;
    if (wideRef.current) {
      report("low");
      return;
    }
    settle(mode === "home" ? homeDetent : "low");
  }, [mode]);

  // A sheet that stops being lowerable can't stay lowered.
  useLayoutEffect(() => {
    if (wideRef.current || detentRef.current !== "min" || lowerable) return;
    if (gesture.current?.active) return;
    settle("low");
  }, [lowerable, mode]);

  // Each content keeps its scroll position; a new one starts at the top (or where it was left).
  useLayoutEffect(() => {
    keyRef.current = contentKey;
    const body = bodyRef.current;
    if (!body) return;
    const full = wideRef.current || detentRef.current === "high";
    body.scrollTop = full ? (scrolls.get(contentKey) ?? 0) : 0;
  }, [contentKey]);

  // How much of the sheet the home low detent must show: measured from the content, again
  // whenever it changes size (skeleton → rows, a banner appears, Dynamic Type).
  useLayoutEffect(() => {
    const sheet = sheetRef.current;
    const body = bodyRef.current;
    if (!sheet || !body || !peek || wide) return;
    const measure = () => {
      const el = sheet.querySelector(peek);
      if (!el) return;
      const top = sheet.getBoundingClientRect().top;
      const bottom = el.getBoundingClientRect().bottom - top + body.scrollTop;
      const next = Math.ceil(bottom + tabClearance(metricsRef.current.safeBottom));
      setPeekPx((cur) => (cur != null && Math.abs(cur - next) < 2 ? cur : next));
    };
    measure();
    const ro = new ResizeObserver(measure);
    for (const child of Array.from(body.children)) ro.observe(child);
    const mo = new MutationObserver(() => {
      ro.disconnect();
      for (const child of Array.from(body.children)) ro.observe(child);
      measure();
    });
    mo.observe(body, { childList: true });
    return () => {
      ro.disconnect();
      mo.disconnect();
    };
  }, [peek, wide]);

  // The lowered home detent must keep the grabber and header (title, "Updated at", bell) above the
  // floating tab bar: measured from the header, again when it resizes (Dynamic Type, status text).
  useLayoutEffect(() => {
    const sheet = sheetRef.current;
    if (!sheet || wide || mode !== "home") return;
    const head = sheet.querySelector(".sh-sheet__head");
    if (!head) return;
    const measure = () => {
      const bottom = head.getBoundingClientRect().bottom - sheet.getBoundingClientRect().top;
      const next = Math.ceil(bottom + tabClearance(metricsRef.current.safeBottom));
      setMinPx((cur) => (cur != null && Math.abs(cur - next) < 2 ? cur : next));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(head);
    return () => ro.disconnect();
  }, [wide, mode]);

  // A new measure moves a lowered home sheet to its new place.
  useLayoutEffect(() => {
    if (wide || modeRef.current !== "home" || detentRef.current !== "min") return;
    if (gesture.current?.active) return;
    if (
      !cancelRef.current &&
      Math.abs(yRef.current - detentY("min", metricsRef.current, "home")) < 1
    )
      return;
    settle("min");
  }, [minPx]);

  // A new peek moves a low home sheet to its new place (retargeting a spring already on its way
  // there), but never fights a finger.
  useLayoutEffect(() => {
    if (wide || modeRef.current !== "home" || detentRef.current !== "low") return;
    if (gesture.current?.active) return;
    if (!cancelRef.current && Math.abs(yRef.current - low()) < 1) return;
    settle("low");
  }, [peekPx]);

  useLayoutEffect(
    () => () => {
      cancelRef.current?.();
    },
    [],
  );

  // A pull down from the top of the scrolled list must move the sheet, not start an overscroll
  // (which would cancel our pointer stream), so that touchmove is cancelled by hand.
  useEffect(() => {
    const el = sheetRef.current;
    if (!el) return;
    let startY = 0;
    const onStart = (e: TouchEvent) => {
      startY = e.touches[0]?.clientY ?? 0;
    };
    const onMove = (e: TouchEvent) => {
      if (wideRef.current) return;
      if (gesture.current?.active) {
        e.preventDefault();
        return;
      }
      const body = bodyRef.current;
      const y = e.touches[0]?.clientY ?? 0;
      if (
        detentRef.current === "high" &&
        body?.contains(e.target as Node) &&
        body.scrollTop <= 0 &&
        y > startY
      ) {
        e.preventDefault();
      }
    };
    el.addEventListener("touchstart", onStart, { passive: true });
    el.addEventListener("touchmove", onMove, { passive: false });
    return () => {
      el.removeEventListener("touchstart", onStart);
      el.removeEventListener("touchmove", onMove);
    };
  }, []);

  // Escape on the detail goes back. Layers above (menus, modals) handle their own Escape
  // first and mark the event handled.
  useEffect(() => {
    if (mode !== "detail") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (document.querySelector(".ui-layer")) return;
      e.preventDefault();
      dismissRef.current?.();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [mode]);

  const down = (zone: Zone) => (e: TargetedPointerEvent<HTMLElement>) => {
    if (wideRef.current) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    swallowClick.current = false;
    const interrupted = cancelRef.current != null;
    cancelRef.current?.();
    cancelRef.current = null;
    gesture.current = {
      id: e.pointerId,
      zone,
      x0: e.clientX,
      y0: e.clientY,
      startY: yRef.current,
      startDetent: detentRef.current,
      active: false,
      interrupted,
      samples: [{ t: performance.now(), y: e.clientY }],
      el: e.currentTarget,
    };
  };

  /** Detail: below the low detent the sheet follows the finger 1:1, since letting go dismisses. */
  const canDismiss = () =>
    modeRef.current === "detail" && dismissRef.current != null && !lowerableRef.current;

  const move = (e: TargetedPointerEvent<HTMLElement>) => {
    const g = gesture.current;
    if (!g || g.id !== e.pointerId) return;
    if (!g.active) {
      const claim = claimGesture(
        g.zone,
        detentRef.current,
        e.clientX - g.x0,
        e.clientY - g.y0,
        bodyRef.current?.scrollTop ?? 0,
      );
      if (claim === "wait") return;
      if (claim === "release") {
        gesture.current = null;
        if (g.interrupted) settle(detentRef.current);
        return;
      }
      g.active = true;
      // The user took the sheet: the replay's way back is forgotten.
      returnTo.current = null;
      swallowClick.current = true;
      try {
        g.el.setPointerCapture(e.pointerId);
      } catch {
        // The pointer may already be gone; tracking still works until pointerup.
      }
      setSettled(false);
      report("moving");
    }
    const [lowY, high, minY] = detentList(
      metricsRef.current,
      modeRef.current,
      lowerableRef.current,
    );
    const max = canDismiss() ? Number.POSITIVE_INFINITY : (minY ?? lowY);
    apply(rubber(g.startY + (e.clientY - g.y0), high, max));
    g.samples.push({ t: performance.now(), y: e.clientY });
    if (g.samples.length > 24) g.samples.shift();
  };

  const up = (e: TargetedPointerEvent<HTMLElement>) => {
    const g = gesture.current;
    if (!g || g.id !== e.pointerId) return;
    gesture.current = null;
    if (!g.active) {
      if (g.interrupted) settle(detentRef.current);
      return;
    }
    const v = e.type === "pointercancel" ? 0 : releaseVelocity(g.samples, performance.now());
    const detents = detentList(metricsRef.current, modeRef.current, lowerableRef.current);
    const names = detentNames(lowerableRef.current);
    const finger = g.startY + (e.clientY - g.y0);
    if (
      e.type === "pointerup" &&
      canDismiss() &&
      shouldDismissDetail(finger, detents[0], g.startDetent, v)
    ) {
      // The list takes over from here: the mode change springs the sheet on from this y.
      dismissRef.current?.();
      return;
    }
    settle(
      names[
        pickDetent(
          yRef.current,
          v,
          detents.filter((d) => d != null),
        )
      ] ?? "low",
      v,
    );
  };

  const handlers = (zone: Zone) => ({
    onPointerDown: down(zone),
    onPointerMove: move,
    onPointerUp: up,
    onPointerCancel: up,
  });

  // A drag that started on a row must not also open it.
  const onClickCapture = (e: MouseEvent) => {
    if (!swallowClick.current) return;
    swallowClick.current = false;
    e.preventDefault();
    e.stopPropagation();
  };

  // Mouse wheel and trackpad in a narrow window: scroll down at the low detent opens the sheet,
  // scroll up at the top of the open sheet closes it.
  const onWheel = (e: WheelEvent) => {
    if (wideRef.current || cancelRef.current || gesture.current) return;
    const body = bodyRef.current;
    if (detentRef.current === "min" && e.deltaY > 4) settle("low");
    else if (detentRef.current === "low" && e.deltaY > 4) settle("high");
    else if (detentRef.current === "high" && (body?.scrollTop ?? 0) <= 0 && e.deltaY < -4) {
      settle("low");
    }
  };

  // Keyboard focus moving onto something hidden below the screen opens the sheet.
  // Only keyboard focus (:focus-visible): focus put back on a row after Back must not open it.
  const onFocusIn = (e: FocusEvent) => {
    if (wideRef.current || detentRef.current === "high") return;
    const el = e.target as HTMLElement;
    if (el.dataset?.restoring != null || !el.matches?.(":focus-visible")) return;
    const r = (e.target as HTMLElement).getBoundingClientRect?.();
    const reserve = modeRef.current === "home" ? 96 : 24;
    if (r && r.bottom > metricsRef.current.height - reserve) settle("high");
  };

  const onScroll = () => {
    const body = bodyRef.current;
    if (body) scrolls.set(keyRef.current, body.scrollTop);
  };

  const full = wide || (detent === "high" && settled);
  const cls = ["sh-sheet", `sh-sheet--${mode}`];
  if (wide) cls.push("sh-sheet--wide");
  if (full) cls.push("sh-sheet--full");
  if (!wide && detent === "high") cls.push("sh-sheet--high");
  if (!wide && detent === "min") cls.push("sh-sheet--min");

  let head: ComponentChildren = null;
  if (header) {
    head = <header class="sh-sheet__head sh-sheet__head--bar">{header}</header>;
  } else if (title) {
    head = (
      <header class="sh-sheet__head" {...(wide ? {} : handlers("handle"))}>
        {titleLead ? (
          <div class="sh-sheet__lead">
            {titleLead}
            <h1 class="sh-sheet__title t-large">{title}</h1>
          </div>
        ) : (
          <h1 class="sh-sheet__title t-large">{title}</h1>
        )}
        {headerAction}
      </header>
    );
  }

  return (
    <section
      ref={sheetRef}
      class={cls.join(" ")}
      aria-label={label}
      onClickCapture={onClickCapture}
      onWheel={onWheel}
    >
      {wide ? null : (
        <button
          type="button"
          class="sh-sheet__grab"
          aria-label={grabLabel}
          aria-expanded={detent === "high"}
          onClick={() => settle(toggled(detentRef.current))}
          {...handlers("handle")}
        />
      )}
      {head}
      <div
        ref={bodyRef}
        class="sh-sheet__body"
        onFocusIn={onFocusIn}
        onScroll={onScroll}
        {...(wide ? {} : handlers("body"))}
      >
        {children}
      </div>
    </section>
  );
}
