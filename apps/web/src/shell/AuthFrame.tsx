import type { ComponentChildren } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { MapStage } from "../map/MapStage.tsx";
import { setScene, setStageFrame } from "../map/stage.ts";
import { Toasts } from "../ui/Toasts.tsx";
import { useViewport } from "./viewport.ts";
import "./AuthFrame.css";

/**
 * The frame for the screens outside the tabs: welcome, invite and the first-open
 * check. The bundled outline map sits behind, framed on Europe (it needs no network), with one
 * decorative dotted arc, and a fixed inset sheet at the low-detent position holds the content.
 * The sheet is not draggable, so it has no grabber. Wide screens centre it at 420 px.
 */
export function AuthFrame({ label, children }: { label: string; children: ComponentChildren }) {
  const vp = useViewport();
  const sheet = useRef<HTMLElement>(null);

  // The page itself never scrolls behind the frame (same switch as AppFrame).
  useEffect(() => {
    const root = document.documentElement;
    root.classList.add("lf-frame-on");
    return () => root.classList.remove("lf-frame-on");
  }, []);

  // The map shows nothing of ours here; the camera frames Europe above the sheet, wherever the
  // sheet ends up (content, Dynamic Type and the keyboard change its height).
  useEffect(() => {
    setScene({ mode: "home", flights: [], focus: "all" });
  }, []);
  useEffect(() => {
    const el = sheet.current;
    if (!el) return;
    const report = () =>
      setStageFrame({
        safeTop: vp.safeTop,
        sheetTop: Math.round(el.getBoundingClientRect().top),
        settled: "low",
        wide: false,
        panelWidth: 0,
      });
    report();
    const ro = new ResizeObserver(report);
    ro.observe(el);
    return () => ro.disconnect();
  }, [vp.safeTop, vp.height, vp.width]);

  return (
    <div class="au-frame">
      <MapStage visible outline />
      <div class="au-scrim" aria-hidden="true" />
      <div class="au-sky" aria-hidden="true">
        <svg
          class="au-arc"
          viewBox="0 0 320 120"
          preserveAspectRatio="xMidYMax meet"
          aria-hidden="true"
          focusable="false"
        >
          <path d="M28 104 Q160 -34 292 96" class="au-arc__line" />
          <circle cx="28" cy="104" r="5" class="au-arc__apt" />
          <circle cx="292" cy="96" r="5" class="au-arc__apt" />
        </svg>
      </div>
      <main ref={sheet} class="au-sheet" aria-label={label}>
        {children}
      </main>
      <Toasts placement="bare" />
    </div>
  );
}

/** The first paint on a cold start, before the first answer: the mark and a status line. */
export function AuthWait({ children }: { children: ComponentChildren }) {
  return (
    <main class="au-wait">
      <div class="au-wait__body" role="status">
        {children}
      </div>
    </main>
  );
}
