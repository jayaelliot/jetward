import { useEffect } from "preact/hooks";
import { selectFlights, useStore } from "../data/store.ts";
import { navigate } from "../lib/router.ts";
import { setScene } from "../map/stage.ts";
import { ALERTS_PEEK, Alerts } from "../pages/Alerts.tsx";
import { IconChevronLeft } from "../ui/icons.tsx";
import { HomeSheet } from "./HomeSheet.tsx";
import { MapButtons } from "./MapButtons.tsx";
import "../ui/Disc.css";
import "./Home.css";

/**
 * The alert log in the home frame: the same sheet over the same map as the list
 * (it springs on from where the list stood), with a Back circle ahead of the "Alerts" title.
 */
export function AlertsScreen() {
  const flights = useStore(selectFlights);
  useEffect(() => {
    setScene({ mode: "home", flights, focus: "all" });
  }, [flights]);

  return (
    <>
      <MapButtons />
      <HomeSheet
        mode="home"
        label="Alerts"
        title="Alerts"
        titleLead={
          <button
            type="button"
            class="sh-back"
            aria-label="Back to flights"
            onClick={() => navigate("/")}
          >
            <span class="ui-disc sh-back__disc">
              <IconChevronLeft size={20} stroke={2} />
            </span>
          </button>
        }
        grabLabel="Expand or collapse the alert log"
        peek={ALERTS_PEEK}
        contentKey="alerts"
      >
        <Alerts />
      </HomeSheet>
    </>
  );
}
