import { createObservable, useObservableValue } from "./observable.ts";

/** Small cross-screen UI state: the soft push-permission screen can open from several places. */
let pushPrompt = false;
const promptChanges = createObservable();
const emit = () => promptChanges.emit();

export function openPushPrompt() {
  pushPrompt = true;
  emit();
}

export function closePushPrompt() {
  pushPrompt = false;
  emit();
}

export function usePushPromptOpen(): boolean {
  return useObservableValue(promptChanges, () => pushPrompt);
}

/** Version of the push status: bump after enablePush so banners re-check. */
let pushVersion = 0;
const pushChanges = createObservable();
export function bumpPushStatus() {
  pushVersion++;
  pushChanges.emit();
}
export function usePushVersion(): number {
  // No initial call: the version is read at render and only a bump changes it.
  return useObservableValue(pushChanges, () => pushVersion, false);
}
