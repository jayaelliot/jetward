import { createPortal } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import {
  anyDetailOn,
  DETAIL_KINDS,
  DETAIL_LABELS,
  setAllDetail,
  setDetailKind,
  useAirportDetail,
} from "../map/airport-detail.ts";
import { refitStage } from "../map/stage.ts";
import { GlassButton } from "../ui/GlassButton.tsx";
import { IconNavigation, IconTowerControl, IconTowerControlOff } from "../ui/icons.tsx";
import { useLayerHost } from "../ui/layer.ts";
import { Switch } from "../ui/Segmented.tsx";
import { usePopover } from "../ui/usePopover.ts";
import { MapProjectionButton } from "./MapProjectionButton.tsx";
import { MapStyleButton } from "./MapStyleButton.tsx";
import "./MapButtons.css";

/**
 * Glass buttons over the map. Home has Show my flights, which refits, with the Map /
 * Satellite button and the globe / flat one to its left, and below them the Airport detail switch.
 */
export function MapButtons() {
  return (
    <div class="sh-mapbtns sh-mapbtns--right">
      <div class="sh-mapbtns__row">
        <MapProjectionButton />
        <MapStyleButton />
        <GlassButton
          label="Show my flights"
          overMap
          icon={<IconNavigation size={20} stroke={2} />}
          onClick={refitStage}
        />
      </div>
      <AirportDetailButton />
    </div>
  );
}

/**
 * Airport detail: tap for a panel with one switch per kind of detail (airport
 * codes, runway numbers, VOR and minor beacons, gate names, your flight's gate), plus one for all
 * of them. The panel stays open while you flip switches, so the map can be watched changing; it
 * closes on a tap outside, Escape or Tab. A toggle-ish button: `aria-expanded` says the panel is
 * open, and the tower is lit (accent) while anything shows, struck through in ink when nothing
 * does, so the state does not rest on colour alone. It only shows from the zoom where any detail
 * can draw; below that it is hidden and inert, but stays mounted so its WebGL glass is not
 * rebuilt on every pinch across the threshold.
 */
export function AirportDetailButton() {
  const { prefs, inView } = useAirportDetail();
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  // A stable ref: an inline one would re-run (null, then the element) on every render.
  const wrap = useCallback(
    (el: HTMLDivElement | null) => setAnchor(el?.querySelector<HTMLElement>("button") ?? null),
    [],
  );
  const on = anyDetailOn(prefs);
  const cls = ["sh-detailbtn"];
  if (!inView) cls.push("is-away");
  if (on) cls.push("ui-glassbtn--accent");
  // The map zooms out of range while the panel is open: close it, nothing there would respond.
  useEffect(() => {
    if (!inView) setOpen(false);
  }, [inView]);
  return (
    <div class="sh-detailwrap" ref={wrap}>
      <GlassButton
        label="Airport detail"
        overMap
        class={cls.join(" ")}
        aria-haspopup="dialog"
        aria-expanded={open}
        title="Choose which airport details show on the map"
        inert={!inView}
        aria-hidden={inView ? undefined : "true"}
        tabIndex={inView ? undefined : -1}
        icon={
          on ? (
            <IconTowerControl size={20} stroke={2} />
          ) : (
            <IconTowerControlOff size={20} stroke={2} />
          )
        }
        onClick={() => setOpen((o) => !o)}
      />
      <AirportDetailPanel open={open && inView} anchor={anchor} onClose={() => setOpen(false)} />
    </div>
  );
}

/** The six switches (and "All") as plain rows; Settings reuses it inside its own group. */
export function AirportDetailSwitches({ all = true }: { all?: boolean }) {
  const { prefs } = useAirportDetail();
  return (
    <>
      {all ? (
        <Switch label="All airport detail" checked={anyDetailOn(prefs)} onChange={setAllDetail} />
      ) : null}
      {DETAIL_KINDS.map((k) => (
        <Switch
          key={k}
          label={DETAIL_LABELS[k].label}
          description={DETAIL_LABELS[k].description}
          checked={prefs[k]}
          onChange={(v) => setDetailKind(k, v)}
        />
      ))}
    </>
  );
}

/** A non-modal popover under the button: the map stays live behind it. */
function AirportDetailPanel({
  open,
  anchor,
  onClose,
}: {
  open: boolean;
  anchor: HTMLElement | null;
  onClose: () => void;
}) {
  const host = useLayerHost(open);
  const box = useRef<HTMLDivElement>(null);
  const { pos } = usePopover({
    open,
    host,
    anchor,
    box,
    onClose,
    align: "end",
    initialFocus: '[role="switch"]',
    documentKeys: true,
  });

  if (!open || !host || !pos) return null;
  return createPortal(
    <div
      ref={box}
      class="ui-menu sh-detailpanel"
      role="dialog"
      aria-label="Airport detail"
      style={{ top: `${pos.top}px`, ...(pos.right != null ? { right: `${pos.right}px` } : {}) }}
    >
      <p class="sh-detailpanel__hint">Details appear as you zoom in.</p>
      <div class="sh-detailpanel__list">
        <AirportDetailSwitches />
      </div>
    </div>,
    host,
  );
}
