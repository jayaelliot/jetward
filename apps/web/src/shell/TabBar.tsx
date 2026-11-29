import { useEffect, useRef } from "preact/hooks";
import { navigate } from "../lib/router.ts";
import { GlassButton } from "../ui/GlassButton.tsx";
import { IconPlus, TabFlights, TabPassport, TabSettings } from "../ui/icons.tsx";
import { useRimGlass } from "../ui/use-rim-glass.ts";
import "../ui/glass.css";
import "./TabBar.css";

const TABS = [
  { href: "/", label: "Flights", Icon: TabFlights },
  { href: "/passport", label: "Passport", Icon: TabPassport },
  { href: "/settings", label: "Settings", Icon: TabSettings },
] as const;

export type TabHref = (typeof TABS)[number]["href"];

export interface TabBarProps {
  current: TabHref | null;
  onAddFlight: () => void;
  /** On a flight: both slide down 24 px and fade, and leave the tab order. */
  hidden?: boolean;
}

/**
 * The floating glass tab bar and the round add button. Three tabs:
 * the map is the home screen. In AX sizes the labels hide and the links keep their names.
 */
export function TabBar({ current, onAddFlight, hidden = false }: TabBarProps) {
  const navRef = useRef<HTMLElement>(null);
  const lensRef = useRef<HTMLSpanElement>(null);
  const press = useRef({ id: -1, x0: 0, drag: false, idx: 0, quietUntil: 0 });
  const stopWindowEnd = useRef<(() => void) | null>(null);
  const rimRef = useRef<HTMLCanvasElement>(null);
  const rimmed = useRimGlass(navRef, rimRef, lensRef);
  const index = TABS.findIndex((t) => t.href === current);
  const navClass = ["sh-tabbar", "ui-glass", hidden && "sh-chrome--hidden", rimmed && "is-rim"]
    .filter(Boolean)
    .join(" ");

  // Liquid-glass lens: it grows under a finger and can be dragged between tabs (like the iOS
  // tab bar). A plain tap is left to the links and the router; only a drag navigates itself.
  const geometry = () => {
    const rect = navRef.current?.getBoundingClientRect();
    if (!rect) return null;
    return { left: rect.left + 4, col: (rect.width - 8) / TABS.length };
  };
  const onDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    stopWindowEnd.current?.();
    const p = press.current;
    p.id = e.pointerId;
    p.x0 = e.clientX;
    p.drag = false;
    navRef.current?.classList.add("is-pressed");
    const endOnWindow = (event: PointerEvent) => {
      if (event.pointerId === p.id) onUp(event);
    };
    const removeWindowEnd = () => {
      window.removeEventListener("pointerup", endOnWindow);
      window.removeEventListener("pointercancel", endOnWindow);
      if (stopWindowEnd.current === removeWindowEnd) stopWindowEnd.current = null;
    };
    stopWindowEnd.current = removeWindowEnd;
    window.addEventListener("pointerup", endOnWindow);
    window.addEventListener("pointercancel", endOnWindow);
  };
  const onMove = (e: PointerEvent) => {
    const p = press.current;
    if (e.pointerId !== p.id) return;
    if (!p.drag) {
      if (Math.abs(e.clientX - p.x0) < 8) return;
      const g = geometry();
      if (!g) return;
      p.drag = true;
      try {
        navRef.current?.setPointerCapture(e.pointerId);
      } catch {
        // The pointer is already gone; the drag still works without capture.
      }
      navRef.current?.classList.add("is-dragging");
      const x = Math.min(Math.max(e.clientX - g.left - g.col / 2, 0), g.col * (TABS.length - 1));
      p.idx = Math.round(x / g.col);
      lensRef.current?.style.setProperty("--lens-x", `${x}px`);
      return;
    }
    const g = geometry();
    if (!g) return;
    const x = Math.min(Math.max(e.clientX - g.left - g.col / 2, 0), g.col * (TABS.length - 1));
    p.idx = Math.round(x / g.col);
    lensRef.current?.style.setProperty("--lens-x", `${x}px`);
  };
  function onUp(e: PointerEvent) {
    const p = press.current;
    if (e.pointerId !== p.id) return;
    p.id = -1;
    stopWindowEnd.current?.();
    navRef.current?.classList.remove("is-pressed", "is-dragging");
    if (!p.drag) return;
    p.drag = false;
    p.quietUntil = performance.now() + 400; // the click that follows a drag is ignored
    lensRef.current?.style.removeProperty("--lens-x");
    const target = TABS[p.idx];
    if (e.type === "pointerup" && target && p.idx !== index) navigate(target.href);
  }
  useEffect(() => () => stopWindowEnd.current?.(), []);

  const onClickCapture = (e: MouseEvent) => {
    if (performance.now() < press.current.quietUntil) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  return (
    <>
      <nav
        ref={navRef}
        class={navClass}
        style={{ "--i": Math.max(index, 0) }}
        aria-label="Sections"
        inert={hidden}
        aria-hidden={hidden ? "true" : undefined}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onClickCapture={onClickCapture}
      >
        {/* The WebGL edge light (rim-glass.ts); first child so the lens and tabs sit above it. */}
        {/* biome-ignore lint/a11y/noAriaHiddenOnFocusable: a canvas is not focusable; the rule misreads it */}
        <canvas ref={rimRef} class="sh-tabbar__rim" aria-hidden="true" />
        <span
          ref={lensRef}
          class={index < 0 ? "sh-lens sh-lens--none" : "sh-lens"}
          aria-hidden="true"
        />
        {TABS.map((t) => (
          <a
            key={t.href}
            href={t.href}
            class="sh-tab"
            aria-label={t.label}
            aria-current={current === t.href ? "page" : undefined}
          >
            <t.Icon size={24} />
            <span class="sh-tab__label" aria-hidden="true">
              {t.label}
            </span>
          </a>
        ))}
      </nav>
      <GlassButton
        class={hidden ? "sh-add sh-chrome--hidden" : "sh-add"}
        inert={hidden}
        aria-hidden={hidden ? "true" : undefined}
        size="lg"
        accent
        rim
        label="Add a flight"
        icon={<IconPlus size={26} stroke={2.4} />}
        onClick={onAddFlight}
      />
    </>
  );
}
