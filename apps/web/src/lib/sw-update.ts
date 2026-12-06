/**
 * App updates. The service worker skips waiting (sw.ts), so a new version takes over as soon as it is
 * installed. This page then reloads the next time it is hidden (app switched away, screen locked), so
 * nobody loses what they are typing and an installed app that is never closed still gets new versions.
 * Browsers only look for a new sw.js on navigation, which a single-page app rarely does, so we also
 * ask for an update check whenever the app comes back to the foreground.
 */
export interface ControllerState {
  hadController: boolean;
}

/**
 * Whether a `controllerchange` should lead to a reload. The first change on a page loaded without a
 * controller is the first install (the page is already current): skip it once, then every later change
 * is a real update.
 */
export function shouldReloadOnControllerChange(state: ControllerState): {
  reload: boolean;
  next: ControllerState;
} {
  return { reload: state.hadController, next: { hadController: true } };
}

export function installSwUpdate() {
  const sw = typeof navigator === "undefined" ? undefined : navigator.serviceWorker;
  if (!sw) return;
  // No controller at load = first install; the page is already current, nothing to reload.
  let controllerState: ControllerState = { hadController: Boolean(sw.controller) };
  let pending = false;
  let reloading = false;
  const reload = () => {
    if (reloading) return;
    reloading = true;
    location.reload();
  };
  sw.addEventListener("controllerchange", () => {
    const decision = shouldReloadOnControllerChange(controllerState);
    controllerState = decision.next;
    if (!decision.reload) return;
    if (document.visibilityState === "hidden") reload();
    else pending = true;
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      if (pending) reload();
      return;
    }
    void sw
      .getRegistration()
      .then((reg) => reg?.update())
      .catch(() => {
        // Offline or the server is unreachable: try again next time.
      });
  });
}
