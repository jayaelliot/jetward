import { useEffect } from "preact/hooks";
import { navigate } from "../../lib/router.ts";
import { useViewport } from "../../shell/viewport.ts";
import { CountrySheet } from "../../ui/CountrySheet.tsx";
import { GlassButton } from "../../ui/GlassButton.tsx";
import { IconX } from "../../ui/icons.tsx";
import { Chips } from "./Chips.tsx";
import { useVisaMap } from "./use-visa-map.ts";
import "./Where.css";

const BACK = "/passport/where";
/** The chip bar's height plus its air at the bottom: the globe is framed above it. */
const BAR_FIT_H = 76;

/**
 * The full-screen Where-can-I-go map: the shared stage in its "visa" mode draws the
 * countries and takes the taps (map/visa-layers.ts, stage-engine.ts); this page owns the chip, the
 * selection and the country sheet, and puts a Close button and the chips over the map. The chips
 * are the legend. Back and Escape close, and Close returns to the same spot on the Where
 * page. The map is a globe, as the desktop Visa view is; the frame it reports puts the whole globe
 * between the Close button and the chips.
 */
export function VisaMap() {
  const { height: vh, safeTop, safeBottom } = useViewport();
  const { model, filter, setFilter, picked, open, setOpen, matrix, mine, nothing } = useVisaMap({
    frame: {
      safeTop,
      sheetTop: vh - safeBottom - BAR_FIT_H,
      settled: "low",
      wide: false,
      panelWidth: 0,
    },
  });

  // Without a passport or the table there is nothing to draw: back to the Where page's own state.
  useEffect(() => {
    if (nothing) navigate(BACK);
  }, [nothing]);

  const close = () => navigate(BACK);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || open) return;
      close();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <section class="wg-vm" aria-label="World map, full screen">
      <div class="wg-vm__close">
        <GlassButton
          overMap
          label="Close map"
          icon={<IconX size={20} stroke={2.2} />}
          onClick={close}
        />
      </div>
      {model ? (
        <div class="wg-vm__bar">
          <Chips chips={model.chips} filter={filter} onFilter={setFilter} />
        </div>
      ) : null}
      <p class="vh">Tap a country for details. The list view has every country.</p>
      {matrix ? (
        <CountrySheet
          open={open}
          code={picked}
          passports={mine}
          matrix={matrix}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </section>
  );
}
