import { type ComponentChildren, createPortal, type TargetedPointerEvent } from "preact";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import {
  animateSpring,
  releaseVelocity,
  rubber,
  type Sample,
  shouldDismissModal,
} from "../shell/sheet-physics.ts";
import { Button } from "./Button.tsx";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { IconChevronLeft } from "./icons.tsx";
import { isolate, isWideLayout, prefersReducedMotion, trapTab, useLayerHost } from "./layer.ts";
import "./ModalSheet.css";

/* ---- Ask before throwing away unsaved input ---------------------------------------- */

interface CloseGuard {
  /** Close now, or ask first when there is unsaved input. */
  request: () => void;
  asking: boolean;
  keep: () => void;
  discard: () => void;
}

/**
 * Close guard for sheets with unsaved input. `request()` closes straight away when
 * nothing is dirty, otherwise it raises the "Discard …?" question; `discard()` then closes.
 */
function useCloseGuard(dirty: boolean, onClose: () => void): CloseGuard {
  const [asking, setAsking] = useState(false);
  const request = useCallback(() => {
    if (dirty) setAsking(true);
    else onClose();
  }, [dirty, onClose]);
  const keep = useCallback(() => setAsking(false), []);
  const discard = useCallback(() => {
    setAsking(false);
    onClose();
  }, [onClose]);
  return { request, asking, keep, discard };
}

/* ---- Modal sheet ------------------------------------------------------------------------- */

export interface ModalSheetProps {
  open: boolean;
  title: string;
  /** Runs once closing is settled (after the discard question, if any). */
  onClose: () => void;
  /** "large": Add flight, Edit booking. "fit": push prompt, confirms (up to 85dvh). */
  size?: "large" | "fit";
  /** Optional trailing action in the nav row. */
  action?: ComponentChildren;
  /** Leading button text; null hides it (fit-content sheets that close from their own buttons). */
  cancelLabel?: string | null;
  /**
   * A step inside the sheet (Add by hand, an airport list): the leading button becomes
   * "‹ Back" and runs this instead of closing. Escape, a scrim tap and a drag still close.
   */
  onBack?: (() => void) | undefined;
  backLabel?: string;
  /** Keep the title for screen readers only, when the content carries its own heading. */
  titleHidden?: boolean;
  /** Pinned under the body, above the keyboard: the primary button. */
  footer?: ComponentChildren;
  /** Unsaved input: closing asks first. */
  dirty?: boolean;
  /** The discard question, e.g. "Discard this flight?" */
  discardTitle?: string;
  children: ComponentChildren;
}

const EXIT_MS = 280;
const EXIT_MS_REDUCED = 200;
const DRAG_SLOP = 4;

/**
 * Modal sheet: slides up over a scrim, traps focus, closes on Escape, a scrim tap,
 * Cancel or a downward drag, and gives focus back to the opener. On wide screens it is a centred
 * dialog. Grouped rows inside it sit on --raised.
 */
export function ModalSheet({
  open,
  title,
  onClose,
  size = "large",
  action,
  cancelLabel = "Cancel",
  onBack,
  backLabel = "Back",
  titleHidden = false,
  footer,
  dirty = false,
  discardTitle = "Discard your changes?",
  children,
}: ModalSheetProps) {
  const [mounted, setMounted] = useState(open);
  const [shown, setShown] = useState(false);
  const [kb, setKb] = useState(0);
  const host = useLayerHost(mounted);
  const root = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const opener = useRef<Element | null>(null);
  const id = useId();
  const guard = useCloseGuard(dirty, onClose);

  // Mount, then flip `shown` on the next frame so the entrance transition runs.
  useEffect(() => {
    if (open) {
      opener.current = document.activeElement;
      setMounted(true);
      return;
    }
    setShown(false);
    const t = setTimeout(
      () => {
        setMounted(false);
        const back = opener.current;
        opener.current = null;
        if (back instanceof HTMLElement && back.isConnected) back.focus();
      },
      prefersReducedMotion() ? EXIT_MS_REDUCED : EXIT_MS,
    );
    return () => clearTimeout(t);
  }, [open]);

  useEffect(() => {
    if (!open || !mounted || !host) return;
    const restore = isolate(host);
    let raf = requestAnimationFrame(() => {
      raf = requestAnimationFrame(() => {
        setShown(true);
        const first = panel.current?.querySelector<HTMLElement>("[data-autofocus]");
        (first ?? panel.current)?.focus({ preventScroll: true });
      });
    });
    return () => {
      cancelAnimationFrame(raf);
      restore();
    };
  }, [open, mounted, host]);

  // Keep the footer above the on-screen keyboard (visualViewport).
  useEffect(() => {
    const vv = window.visualViewport;
    if (!mounted || !vv) return;
    const update = () =>
      setKb(Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)));
    update();
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    return () => {
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
    };
  }, [mounted]);

  /* Drag to dismiss from the grabber and nav row. */
  const drag = useRef<{
    id: number;
    y0: number;
    x0: number;
    y: number;
    live: boolean;
    samples: Sample[];
  } | null>(null);
  const cancelSpring = useRef<(() => void) | null>(null);

  const setY = (y: number | null) => {
    const el = panel.current;
    if (el) el.style.transform = y === null ? "" : `translateY(${y}px)`;
  };

  const onPointerDown = (e: TargetedPointerEvent<HTMLElement>) => {
    if (e.button !== 0 || isWideLayout()) return;
    if ((e.target as HTMLElement).closest("button, a, input, select, textarea")) return;
    cancelSpring.current?.();
    cancelSpring.current = null;
    const now = performance.now();
    const current = panel.current ? new DOMMatrix(getComputedStyle(panel.current).transform).f : 0;
    drag.current = {
      id: e.pointerId,
      y0: e.clientY - current,
      x0: e.clientX,
      y: current,
      live: current !== 0,
      samples: [{ t: now, y: current }],
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // The pointer is already gone; the drag still works without capture.
    }
  };

  const onPointerMove = (e: TargetedPointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const raw = e.clientY - d.y0;
    if (!d.live) {
      if (Math.abs(raw) < DRAG_SLOP) return;
      if (Math.abs(e.clientX - d.x0) > Math.abs(raw)) {
        drag.current = null;
        return;
      }
      d.live = true;
      root.current?.classList.add("is-dragging");
    }
    d.y = rubber(raw, 0, Number.POSITIVE_INFINITY);
    const now = performance.now();
    d.samples.push({ t: now, y: d.y });
    if (d.samples.length > 12) d.samples.shift();
    setY(d.y);
  };

  const settleBack = (from: number, v: number) => {
    root.current?.classList.add("is-dragging");
    if (prefersReducedMotion()) {
      setY(null);
      root.current?.classList.remove("is-dragging");
      return;
    }
    cancelSpring.current = animateSpring({ y: from, v }, 0, setY, () => {
      cancelSpring.current = null;
      setY(null);
      root.current?.classList.remove("is-dragging");
    });
  };

  const onPointerEnd = (e: TargetedPointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    if (!d.live) return;
    const v = releaseVelocity(d.samples, performance.now());
    const height = panel.current?.getBoundingClientRect().height ?? 1;
    if (e.type === "pointerup" && shouldDismissModal(d.y, v, height) && !dirty) {
      // Leave from where the finger let go: the inline transform stays until `shown` drops,
      // so the exit transition starts from it.
      root.current?.classList.remove("is-dragging");
      guard.request();
      return;
    }
    settleBack(d.y, v);
    if (e.type === "pointerup" && shouldDismissModal(d.y, v, height)) guard.request();
  };

  useEffect(() => () => cancelSpring.current?.(), []);
  useLayoutEffect(() => {
    if (!shown) setY(null);
  }, [shown]);

  if (!mounted || !host) return null;

  const cls = ["ui-modal", `ui-modal--${size}`];
  if (shown) cls.push("is-shown");
  if (footer) cls.push("ui-modal--has-foot");
  if (kb > 0) cls.push("ui-modal--kb");
  // No nav row at all when it would be empty (a fit sheet whose content has its own heading).
  const bare = titleHidden && !onBack && !cancelLabel && !action;
  const dragProps = {
    onPointerDown,
    onPointerMove,
    onPointerUp: onPointerEnd,
    onPointerCancel: onPointerEnd,
  };

  return createPortal(
    <div ref={root} class={cls.join(" ")} style={{ "--kb": `${kb}px` }}>
      <div class="ui-modal__scrim" aria-hidden="true" onClick={guard.request} />
      <div
        ref={panel}
        class="ui-modal__panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-t`}
        tabIndex={-1}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            guard.request();
            return;
          }
          if (panel.current) trapTab(e, panel.current);
        }}
      >
        <div class="ui-modal__grab" aria-hidden="true" {...dragProps} />
        {bare ? (
          <h2 id={`${id}-t`} class="vh">
            {title}
          </h2>
        ) : (
          <div class="ui-modal__nav" {...dragProps}>
            <div>
              {onBack ? (
                <Button
                  variant="plain"
                  class="ui-modal__cancel"
                  icon={<IconChevronLeft size={20} stroke={2.4} />}
                  onClick={onBack}
                >
                  {backLabel}
                </Button>
              ) : cancelLabel ? (
                <Button variant="plain" class="ui-modal__cancel" onClick={guard.request}>
                  {cancelLabel}
                </Button>
              ) : null}
            </div>
            <h2 id={`${id}-t`} class={titleHidden ? "vh" : "ui-modal__title"}>
              {title}
            </h2>
            <div>{action}</div>
          </div>
        )}
        <div class="ui-modal__body">{children}</div>
        {footer ? <div class="ui-modal__foot">{footer}</div> : null}
      </div>
      <ConfirmDialog
        open={guard.asking}
        title={discardTitle}
        cancelLabel="Keep editing"
        confirmLabel="Discard"
        onCancel={guard.keep}
        onConfirm={guard.discard}
      />
    </div>,
    host,
  );
}
