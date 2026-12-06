import { createObservable, useObservableValue } from "./observable.ts";

/** One toast at a time, optionally with an action ("Undo"). Rendered by ui/Toasts.tsx. It clears
 * after 4 s, or 6 s with an action. */
export interface ToastItem {
  id: number;
  text: string;
  actionLabel?: string;
  onAction?: () => void;
}

let current: ToastItem | null = null;
let seq = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
let currentMs = 0;
const changes = createObservable();

function emit() {
  changes.emit();
}

export function dismissToast() {
  if (timer) clearTimeout(timer);
  timer = null;
  current = null;
  emit();
}

export function showToast(text: string, action?: { label: string; run: () => void }, ms = 4000) {
  if (timer) clearTimeout(timer);
  current = {
    id: ++seq,
    text,
    ...(action ? { actionLabel: action.label, onAction: action.run } : {}),
  };
  currentMs = action ? Math.max(ms, 6000) : ms;
  emit();
  timer = setTimeout(dismissToast, currentMs);
}

/** Hold the toast while the pointer or focus is on it; letting go restarts its full time. */
export function holdToast(held: boolean) {
  if (!current) return;
  if (timer) clearTimeout(timer);
  timer = held ? null : setTimeout(dismissToast, currentMs);
}

export function useToast(): ToastItem | null {
  return useObservableValue(changes, () => current);
}
