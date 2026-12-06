import { type ComponentChildren, createPortal } from "preact";
import { useEffect, useId, useRef } from "preact/hooks";
import { Button } from "./Button.tsx";
import { isolate, trapTab, useLayerHost } from "./layer.ts";
import "./ModalSheet.css";

export interface ConfirmDialogProps {
  open: boolean;
  /** A question that names the thing: "Remove KL 897?", "Discard this flight?" */
  title: string;
  message?: ComponentChildren;
  /** The safe choice; it has focus when the dialog opens. */
  cancelLabel?: string;
  confirmLabel: string;
  /** Red confirm button (removals, discards). */
  destructive?: boolean;
  /** While set, the confirm button shows this label with a spinner and both buttons stop. */
  busy?: string | false;
  onCancel: () => void;
  onConfirm: () => void;
}

/**
 * Alert dialog for one decision. Escape and a tap outside
 * choose the safe option; focus returns to whatever had it before.
 */
export function ConfirmDialog({
  open,
  title,
  message,
  cancelLabel = "Cancel",
  confirmLabel,
  destructive = true,
  busy = false,
  onCancel,
  onConfirm,
}: ConfirmDialogProps) {
  const host = useLayerHost(open);
  const box = useRef<HTMLDivElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open || !host || !box.current) return;
    const opener = document.activeElement;
    const restore = isolate(host);
    box.current.querySelector<HTMLElement>("[data-safe]")?.focus();
    return () => {
      restore();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, [open, host]);

  if (!open || !host) return null;
  return createPortal(
    <div class="ui-alert-wrap">
      <div class="ui-alert__scrim" aria-hidden="true" onClick={onCancel} />
      <div
        ref={box}
        class="ui-alert"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={`${id}-t`}
        aria-describedby={message ? `${id}-m` : undefined}
        tabIndex={-1}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            onCancel();
            return;
          }
          if (box.current) trapTab(e, box.current);
        }}
      >
        <h2 id={`${id}-t`} class="ui-alert__title">
          {title}
        </h2>
        {message ? (
          <p id={`${id}-m`} class="ui-alert__msg">
            {message}
          </p>
        ) : null}
        <div class="ui-alert__actions">
          <Button variant="secondary" data-safe="" disabled={busy !== false} onClick={onCancel}>
            {cancelLabel}
          </Button>
          <Button
            variant={destructive ? "destructive" : "primary"}
            fill={destructive}
            loading={busy}
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>,
    host,
  );
}
