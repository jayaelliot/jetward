import { useEffect, useState } from "preact/hooks";
import type { PassportModel } from "./model.ts";
import {
  initialOpen,
  type OpenState,
  readOpen,
  sameOpen,
  toggled,
  writeOpen,
} from "./open-state.ts";

/**
 * Which rows are open for `userId`, and how to read and flip them. The initial state, the
 * mount-time write and the toggle-then-write order are exactly what the Booklet did inline.
 */
export function useOpenState(userId: string | null, model: PassportModel) {
  // Which rows are open: stored per user; a year with a fresh stamp always opens.
  const [openMap, setOpenMap] = useState<OpenState>(() => initialOpen(userId, model));
  useEffect(() => {
    const stored = readOpen(userId);
    if (!stored || !sameOpen(stored, openMap)) writeOpen(userId, openMap);
    // Once, on mount: later writes happen in `toggle`.
  }, []);
  const isOpen = (id: string) => !!openMap[id];
  const toggle = (id: string) => {
    const next = toggled(openMap, id);
    setOpenMap(next);
    writeOpen(userId, next);
  };
  return { isOpen, toggle };
}
