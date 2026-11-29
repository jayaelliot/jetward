import { setMapStyle, useMapStyle, useSatelliteAllowed } from "../map/map-style-pref.ts";
import { GlassButton } from "../ui/GlassButton.tsx";
import { IconMapStyle } from "../ui/icons.tsx";

/**
 * Map / Satellite: a round glass button left of the location button, in the accent colour
 * while Satellite is on. It shows the stored choice, which is what a tap flips; if the imagery
 * cannot load (offline, or tile errors) the stage shows the Map for now and leaves the choice be.
 * Not shown at all when the server has Satellite off (the default for a new deployment).
 */
export function MapStyleButton() {
  const allowed = useSatelliteAllowed();
  const satellite = useMapStyle() === "satellite";
  if (!allowed) return null;
  return (
    <GlassButton
      label={satellite ? "Map style: Satellite" : "Map style: Map"}
      overMap
      accent={satellite}
      icon={<IconMapStyle size={20} stroke={1.75} />}
      onClick={() => setMapStyle(satellite ? "map" : "satellite")}
    />
  );
}
