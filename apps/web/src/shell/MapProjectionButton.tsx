import { setMapProjection, useMapProjection } from "../map/map-projection-pref.ts";
import { GlassButton } from "../ui/GlassButton.tsx";
import { IconFlatMap } from "../ui/icons.tsx";

/**
 * Globe / flat map: a round glass button beside the Map / Satellite one, in the accent colour while
 * the flat map is on. Remembered per device; the Welcome backdrop is flat anyway and does not show it.
 */
export function MapProjectionButton() {
  const flat = useMapProjection() === "flat";
  return (
    <GlassButton
      label={flat ? "Flat map: on" : "Flat map: off"}
      title={flat ? "Back to the globe" : "Show the flat map"}
      aria-pressed={flat}
      overMap
      accent={flat}
      icon={<IconFlatMap size={20} stroke={1.75} />}
      onClick={() => setMapProjection(flat ? "globe" : "flat")}
    />
  );
}
