import { usablePassports } from "@jetward/core";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { usePassports } from "../../data/passports.ts";
import { selectFlights, useStore } from "../../data/store.ts";
import {
  onVisaPick,
  type StageFrame,
  setPassportView,
  setScene,
  setVisaSelection,
} from "../../map/stage.ts";
import type { VisaScene } from "../../map/visa-layers.ts";
import { useEntryData } from "../../ref/entry-data.ts";
import { activeFilter, type EntryFilter } from "./entry-map.ts";
import { whereModel } from "./where-model.ts";

const NO_FLIGHTS: never[] = [];

export interface VisaMapOptions {
  /**
   * The desktop Passport reports its stage frame with the scene (the world sits in the free area
   * beside the panel). Without it the scene goes alone, as on the phone.
   */
  frame?: StageFrame;
  /** False while the desktop Passport shows its Routes view: the hook then leaves the stage alone. */
  active?: boolean;
}

/**
 * The Where-can-I-go map's state, shared by the phone's full-screen VisaMap and the desktop
 * Passport's Visa view: the passports and the entry table, the chip filter, the scene the stage
 * paints, the picked country and whether its sheet is open.
 */
export function useVisaMap({ frame, active = true }: VisaMapOptions = {}) {
  const { passports, ready } = usePassports();
  const data = useEntryData();
  const flights = useStore(selectFlights);
  const latest = useRef(flights);
  latest.current = flights;
  const [chosen, setFilter] = useState<EntryFilter>("all");
  const [picked, setPicked] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  const matrix = data.matrix;
  const mine = useMemo(
    () => (matrix ? usablePassports(passports, matrix) : []),
    [passports, matrix],
  );
  const model = useMemo(
    () => (matrix && mine.length > 0 ? whereModel(mine, matrix) : null),
    [mine, matrix],
  );
  const filter = model ? activeFilter(model.chips, chosen) : "all";
  const scene = useMemo<VisaScene | undefined>(
    () => (model ? { kinds: model.kinds, filter } : undefined),
    [model, filter],
  );

  // Without a passport or the table there is nothing to draw.
  const nothing = Boolean(
    ready &&
      (passports.length === 0 ||
        data.status === "error" ||
        data.status === "absent" ||
        (matrix && !model)),
  );

  // The map follows the page: its colours (a chip or a passport change repaints, never rebuilds).
  useEffect(() => {
    if (!active) return;
    const next = {
      mode: "visa" as const,
      flights: NO_FLIGHTS,
      focus: "all" as const,
      ...(scene ? { visa: scene } : {}),
    };
    if (frame) setPassportView(next, frame);
    else setScene(next);
  }, [
    active,
    scene,
    frame?.safeTop,
    frame?.sheetTop,
    frame?.settled,
    frame?.wide,
    frame?.panelWidth,
    frame?.desktop,
    frame?.desktopTop,
  ]);

  // Leaving: give home back the scene it expects and drop the ring.
  useEffect(
    () => () => {
      setVisaSelection(null);
      setScene({ mode: "home", flights: latest.current, focus: "all" });
    },
    [],
  );

  useEffect(() => {
    if (!active) return;
    return onVisaPick((id) => {
      setPicked(id);
      setOpen(true);
    });
  }, [active]);
  useEffect(() => setVisaSelection(active && open ? picked : null), [active, open, picked]);

  /** Forget the picked country and close its sheet (the desktop's view switch). */
  function clearPick() {
    setPicked(null);
    setOpen(false);
  }

  return {
    ready,
    data,
    matrix,
    mine,
    model,
    filter,
    setFilter,
    picked,
    pick: (id: string) => {
      setPicked(id);
      setOpen(true);
    },
    open,
    setOpen,
    clearPick,
    nothing,
  };
}
