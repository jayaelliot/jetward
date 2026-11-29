import type { RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";

/** Fixed position of a popover under its button (px from the viewport's top and left/right). */
export interface PopoverPos {
  top: number;
  left?: number;
  right?: number;
}

/** "nearest": hang from the button's nearer edge (Menu). "end": always from its right edge. */
export type PopoverAlign = "nearest" | "end";

/** Where a popover goes: 8 px under the button, at least 8 px from the viewport edge. */
export function placePopover(
  rect: { left: number; right: number; bottom: number; width: number },
  viewportWidth: number,
  align: PopoverAlign,
): PopoverPos {
  const top = Math.round(rect.bottom + 8);
  const right = Math.max(8, Math.round(viewportWidth - rect.right));
  if (align === "end") return { top, right };
  return rect.left + rect.width / 2 > viewportWidth / 2
    ? { top, right }
    : { top, left: Math.max(8, Math.round(rect.left)) };
}

/**
 * What a document-level key press does to a popover whose focus may sit outside it: Escape closes
 * and gives focus back to the button; Tab closes only when focus is not inside the popover.
 */
export function popoverKeyAction(
  key: string,
  focusInside: boolean,
): "close-refocus" | "close" | null {
  if (key === "Escape") return "close-refocus";
  if (key === "Tab" && !focusInside) return "close";
  return null;
}

export interface PopoverOptions {
  open: boolean;
  /** The portal host (useLayerHost); the listeners wait until it exists. */
  host: HTMLElement | null;
  anchor: HTMLElement | null;
  box: RefObject<HTMLElement | null>;
  onClose: () => void;
  align: PopoverAlign;
  /** Focused when the popover opens, if it matches. */
  initialFocus: string;
  /**
   * True: Escape and Tab are handled here on the document (capture phase), per `popoverKeyAction`.
   * False: the caller handles keys itself and calls `close`.
   */
  documentKeys: boolean;
}

/**
 * The shared lifecycle of a popover under a button: position (kept on resize), initial focus, a
 * tap outside closes (pointer capture, ignoring the button itself) and optional document keys.
 * Markup, roles and item keyboard navigation stay with the caller.
 */
export function usePopover(o: PopoverOptions): {
  pos: PopoverPos | null;
  /** Closes; `refocus` also puts focus back on the button. */
  close: (refocus: boolean) => void;
} {
  const { open, host, anchor, box, align, initialFocus, documentKeys } = o;
  const [pos, setPos] = useState<PopoverPos | null>(null);
  const live = useRef({ anchor, onClose: o.onClose });
  live.current = { anchor, onClose: o.onClose };

  useLayoutEffect(() => {
    if (!open || !anchor) return;
    const place = () => setPos(placePopover(anchor.getBoundingClientRect(), innerWidth, align));
    place();
    addEventListener("resize", place);
    return () => removeEventListener("resize", place);
  }, [open, anchor, align]);

  useEffect(() => {
    if (!open || !host) return;
    box.current?.querySelector<HTMLElement>(initialFocus)?.focus({ preventScroll: true });
  }, [open, host, box, initialFocus]);

  useEffect(() => {
    if (!open || !host) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (box.current?.contains(t) || live.current.anchor?.contains(t)) return;
      live.current.onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      const action = popoverKeyAction(e.key, !!box.current?.contains(document.activeElement));
      if (action === "close-refocus") {
        e.stopPropagation();
        live.current.onClose();
        live.current.anchor?.focus({ preventScroll: true });
      } else if (action === "close") {
        live.current.onClose();
      }
    };
    document.addEventListener("pointerdown", onDown, true);
    if (documentKeys) document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      if (documentKeys) document.removeEventListener("keydown", onKey, true);
    };
  }, [open, host, box, documentKeys]);

  const close = (refocus: boolean) => {
    o.onClose();
    if (refocus) anchor?.focus({ preventScroll: true });
  };

  return { pos, close };
}
