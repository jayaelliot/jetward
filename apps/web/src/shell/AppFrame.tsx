import type { ComponentChildren } from "preact";
import { createPortal } from "preact/compat";
import { useEffect, useState } from "preact/hooks";
import { Toasts } from "../ui/Toasts.tsx";
import { MapCredit } from "./MapCredit.tsx";
import { TabBar, type TabHref } from "./TabBar.tsx";
import { panelWidth, useViewport } from "./viewport.ts";
import "./AppFrame.css";

export interface AppFrameProps {
  /** The sheet (HomeSheet with its content). */
  children: ComponentChildren;
  tab: TabHref | null;
  onAddFlight: () => void;
  /**
   * "detail": the tab bar and add button slide away and toasts drop to the safe area.
   * "page": a tab page on --canvas with no map (Settings, and the pages pushed from it).
   * "map-page": a full-screen page on the map with no tab bar (the Passport route map).
   */
  chrome?: "home" | "detail" | "page" | "map-page";
}

/**
 * The home frame: the map stage behind (mounted by App, so it outlives this
 * frame), the light-mode status-bar scrim, the credit, the screen (map buttons and the sheet), the
 * tab bar with the add button, and the toasts. Back to front, in that order.
 */
export function AppFrame({ children, tab, onAddFlight, chrome = "home" }: AppFrameProps) {
  const vp = useViewport();
  const toastHost = useBodyHost();

  // The page itself must not scroll or bounce behind the frame.
  useEffect(() => {
    const root = document.documentElement;
    root.classList.add("lf-frame-on");
    return () => root.classList.remove("lf-frame-on");
  }, []);

  return (
    <div
      class={chrome === "home" ? "sh-frame" : `sh-frame sh-frame--${chrome}`}
      style={{ "--panel-w": `${panelWidth(vp.width)}px` }}
    >
      {chrome === "page" ? null : (
        <>
          <div class="sh-scrim" aria-hidden="true" />
          <MapCredit />
        </>
      )}
      {children}
      <TabBar
        current={tab}
        onAddFlight={onAddFlight}
        hidden={chrome === "detail" || chrome === "map-page"}
      />
      {toastHost
        ? createPortal(
            <Toasts placement={chrome === "detail" || chrome === "map-page" ? "bare" : "tabs"} />,
            toastHost,
          )
        : null}
    </div>
  );
}

/** An element on <body>, outside #app, for the toasts (fixed, never under a transform). */
function useBodyHost(): HTMLElement | null {
  const [host, setHost] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const el = document.createElement("div");
    el.className = "sh-toast-host";
    el.setAttribute("data-keep-live", "");
    document.body.appendChild(el);
    setHost(el);
    return () => el.remove();
  }, []);
  return host;
}
