import { type ComponentChildren, createPortal } from "preact";
import { useRef } from "preact/hooks";
import { IconCheck, IconChevronRight } from "./icons.tsx";
import { useLayerHost } from "./layer.ts";
import { usePopover } from "./usePopover.ts";
import "./Menu.css";

export interface MenuItem {
  label: string;
  icon?: ComponentChildren;
  onSelect: () => void;
  destructive?: boolean;
  /** Shown under the label, e.g. why it is disabled ("Needs a connection"). */
  note?: string | undefined;
  disabled?: boolean;
  /** A checkable item: its state (a check mark shows when on). Absent = a plain item. */
  checked?: boolean;
  /** A hairline above this item to set it apart from the group before it. */
  separatorBefore?: boolean;
  /** A trailing chevron: the item opens something (a sheet). */
  chevron?: boolean;
}

export interface MenuProps {
  open: boolean;
  /** The button that opened it: the menu hangs under it, and focus returns to it. */
  anchor: HTMLElement | null;
  label: string;
  items: MenuItem[];
  onClose: () => void;
}

/**
 * A popover menu: --raised, radius 16, --shadow-2, 44 px rows, role="menu".
 * It portals to <body> (the sheet's transform would clip it), hangs under its button, aligned to
 * the button's nearer edge, and closes on Escape, Tab, a tap outside or a choice. Arrow keys,
 * Home and End move between items; focus returns to the button.
 */
export function Menu({ open, anchor, label, items, onClose }: MenuProps) {
  const host = useLayerHost(open);
  const box = useRef<HTMLDivElement>(null);
  const { pos, close } = usePopover({
    open,
    host,
    anchor,
    box,
    onClose,
    align: "nearest",
    initialFocus: '[role="menuitem"]:not([disabled])',
    documentKeys: false,
  });

  const onKeyDown = (e: KeyboardEvent) => {
    const list = Array.from(
      box.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])') ?? [],
    );
    const i = list.indexOf(document.activeElement as HTMLElement);
    const go = (n: number) => {
      e.preventDefault();
      list[(n + list.length) % list.length]?.focus();
    };
    switch (e.key) {
      case "Escape":
        e.preventDefault();
        e.stopPropagation();
        close(true);
        return;
      case "Tab":
        close(false);
        return;
      case "ArrowDown":
        go(i + 1);
        return;
      case "ArrowUp":
        go(i - 1);
        return;
      case "Home":
        go(0);
        return;
      case "End":
        go(list.length - 1);
        return;
    }
  };

  if (!open || !host || !pos) return null;
  return createPortal(
    <div
      ref={box}
      class="ui-menu"
      role="menu"
      aria-label={label}
      tabIndex={-1}
      style={{
        top: `${pos.top}px`,
        ...(pos.left != null ? { left: `${pos.left}px` } : {}),
        ...(pos.right != null ? { right: `${pos.right}px` } : {}),
      }}
      onKeyDown={onKeyDown}
    >
      {items.map((it) => (
        <button
          key={it.label}
          type="button"
          {...(it.checked === undefined
            ? { role: "menuitem" }
            : { role: "menuitemcheckbox", "aria-checked": it.checked })}
          class={[
            "ui-menu__item",
            it.destructive ? "ui-menu__item--bad" : "",
            it.separatorBefore ? "ui-menu__item--sep" : "",
          ]
            .filter(Boolean)
            .join(" ")}
          disabled={it.disabled}
          onClick={() => {
            close(false);
            it.onSelect();
          }}
        >
          <span class="ui-menu__text">
            <span>{it.label}</span>
            {it.note ? <span class="ui-menu__note">{it.note}</span> : null}
          </span>
          {it.checked ? (
            <span class="ui-menu__check" aria-hidden="true">
              <IconCheck size={18} stroke={2.4} />
            </span>
          ) : null}
          {it.icon ? <span class="ui-menu__icon">{it.icon}</span> : null}
          {it.chevron ? (
            <span class="ui-menu__chev" aria-hidden="true">
              <IconChevronRight size={16} stroke={2.4} />
            </span>
          ) : null}
        </button>
      ))}
    </div>,
    host,
  );
}
