import { render } from "preact";
import { App } from "./App.tsx";
import { renewSubscription } from "./data/push.ts";
import { getState, subscribe } from "./data/store.ts";
import { startSync } from "./data/sync.ts";
import { applyStoredTheme, bootMe, clearMe, refreshMe } from "./lib/me.ts";
import { installRouter } from "./lib/router.ts";
import { installSwUpdate } from "./lib/sw-update.ts";
import { installTypeScale } from "./lib/type-scale.ts";
import { bumpPushStatus } from "./lib/ui.ts";
import { refreshSatelliteAllowed } from "./map/map-style-pref.ts";
import { installAppHeight } from "./shell/viewport.ts";
// Order matters: tokens first, then the base that uses them.
import "./styles/tokens.css";
import "./styles/base.css";

// No page zoom, like a native app (owner, 2026-11-08). iOS ignores user-scalable=no in some
// modes, so the pinch gesture is cancelled here too. The map uses touch events, not these, so it
// still pinches to zoom.
for (const type of ["gesturestart", "gesturechange"]) {
  document.addEventListener(type, (e) => e.preventDefault(), { passive: false });
}

// Focus ring only after keyboard use (see base.css): programmatic focus on launch must stay quiet.
document.addEventListener(
  "keydown",
  (e) => {
    if (!["Shift", "Control", "Alt", "Meta"].includes(e.key))
      document.documentElement.dataset.kbd = "";
  },
  true,
);
for (const type of ["pointerdown", "touchstart"]) {
  document.addEventListener(type, () => delete document.documentElement.dataset.kbd, true);
}

applyStoredTheme();
installAppHeight();
installTypeScale();
installRouter();
installSwUpdate();
render(<App />, document.getElementById("app") as HTMLElement);

// Keep what is stored on the device from being evicted (offline log, outbox). Safe to ignore.
void navigator.storage?.persist?.();

startSync();
void bootMe();
void refreshSatelliteAllowed();

// Signed in: renew the push subscription once per app open. Never prompts.
let prev = getState().auth;
let renewed = false;
subscribe(() => {
  const auth = getState().auth;
  if (auth === prev) return;
  const was = prev;
  prev = auth;
  if (auth === "signed_out") {
    clearMe();
    renewed = false;
  }
  if (auth === "signed_in") {
    if (was === "signed_out") void refreshMe();
    if (!renewed) {
      renewed = true;
      void renewSubscription().then(bumpPushStatus);
    }
  }
});
