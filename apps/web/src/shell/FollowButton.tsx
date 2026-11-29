import { useEffect } from "preact/hooks";
import { setFollow, useFollow } from "../map/stage.ts";
import { GlassButton } from "../ui/GlassButton.tsx";
import { IconNavigation2 } from "../ui/icons.tsx";

/**
 * Follow the plane: a glass circle in the detail map's buttons, shown while the
 * plane has a fix at most ten minutes old (`available`). On, the map centres on the plane about
 * once a second; dragging or zooming the map turns it off (stage-engine.ts). Off by default and
 * not remembered. The button says its state in its label, and is lit (accent) while on.
 */
export function FollowButton({ available }: { available: boolean }) {
  const on = useFollow();
  // The fix went stale or the plane landed: nothing to follow any more.
  useEffect(() => {
    if (!available) setFollow(false);
  }, [available]);
  if (!available) return null;
  return (
    <GlassButton
      label={`Follow the plane: ${on ? "on" : "off"}`}
      overMap
      accent={on}
      icon={<IconNavigation2 size={20} stroke={2} />}
      onClick={() => setFollow(!on)}
    />
  );
}
