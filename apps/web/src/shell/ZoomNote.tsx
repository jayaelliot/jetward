import { offPageZoom } from "../lib/platform.ts";
import { Banner } from "../ui/Banner.tsx";
import { useViewport } from "./viewport.ts";

/**
 * Shown on the sign-in screens when Safari zooms the app: the layout is drawn for
 * 100 %, and at other zooms iOS leaves a strip at the bottom of the Home Screen app. We say how to
 * fix it rather than undo the person's setting in code.
 */
export function ZoomNote({ installed }: { installed: boolean }) {
  useViewport(); // re-read after rotation
  const zoom = offPageZoom();
  if (zoom === null) return null;
  return (
    <Banner tone="neutral" title={`Safari is zooming this app to ${zoom} %`} class="au-banner">
      {installed
        ? "Jetward is made for 100 %. Open this app's address in Safari, tap aA and choose 100 %. Then reopen the app. If it still looks small, add it to the Home Screen again."
        : "Jetward is made for 100 %. Tap aA in the address bar and choose 100 % before you add it to the Home Screen. Other sites keep their zoom."}
    </Banner>
  );
}
