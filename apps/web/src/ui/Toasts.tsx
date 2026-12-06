import type { TargetedPointerEvent } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { dismissToast, holdToast, type ToastItem, useToast } from "../lib/toast.ts";
import "./glass.css";
import "./Toasts.css";

const LEAVE_MS = 160;
const SWIPE_PX = 24;

export interface ToastsProps {
  /** "tabs": 12 px above the tab bar (default). "bare": above the safe area (flight detail). */
  placement?: "tabs" | "bare";
}

/**
 * Toast host. One toast at a time from lib/toast.ts, in a polite live region.
 * It holds while hovered, pressed or focused, and a swipe down dismisses it.
 */
export function Toasts({ placement = "tabs" }: ToastsProps) {
  const live = useToast();
  const [shown, setShown] = useState<ToastItem | null>(live);
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    if (live) {
      setShown(live);
      setLeaving(false);
      return;
    }
    if (!shown) return;
    setLeaving(true);
    const t = setTimeout(() => {
      setShown(null);
      setLeaving(false);
    }, LEAVE_MS);
    return () => clearTimeout(t);
  }, [live]);

  return (
    <div
      class={placement === "bare" ? "ui-toasts ui-toasts--bare" : "ui-toasts"}
      aria-live="polite"
      aria-atomic="true"
    >
      {shown ? <Toast key={shown.id} item={shown} leaving={leaving} /> : null}
    </div>
  );
}

function Toast({ item, leaving }: { item: ToastItem; leaving: boolean }) {
  const drag = useRef<{ id: number; y0: number; dy: number } | null>(null);
  const [dy, setDy] = useState(0);

  const onPointerDown = (e: TargetedPointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("button")) return;
    drag.current = { id: e.pointerId, y0: e.clientY, dy: 0 };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // The pointer is already gone; the swipe still works without capture.
    }
    holdToast(true);
  };
  const onPointerMove = (e: TargetedPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    d.dy = Math.max(0, e.clientY - d.y0);
    setDy(d.dy);
  };
  const end = (e: TargetedPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    if (d.dy > SWIPE_PX) {
      dismissToast();
      return;
    }
    setDy(0);
    holdToast(false);
  };

  const dragging = drag.current !== null && dy > 0;
  const cls = ["ui-toast", "ui-glass"];
  if (leaving) cls.push("ui-toast--leaving");
  if (dragging) cls.push("ui-toast--dragging");
  const style =
    dy > 0 && !leaving
      ? { transform: `translateY(${dy}px)`, opacity: String(Math.max(0, 1 - dy / 80)) }
      : undefined;

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: swipe-to-dismiss and hold-on-hover are extras; the toast clears itself and its action is a real button
    <div
      class={cls.join(" ")}
      style={style}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onPointerCancel={end}
      onMouseEnter={() => holdToast(true)}
      onMouseLeave={() => {
        if (!drag.current) holdToast(false);
      }}
      onFocusIn={() => holdToast(true)}
      onFocusOut={() => holdToast(false)}
    >
      <span class="ui-toast__text">{item.text}</span>
      {item.actionLabel && item.onAction ? (
        <button
          type="button"
          class="ui-toast__action"
          onClick={() => {
            item.onAction?.();
            dismissToast();
          }}
        >
          {item.actionLabel}
        </button>
      ) : null}
    </div>
  );
}
