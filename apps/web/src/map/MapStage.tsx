import { useEffect, useRef } from "preact/hooks";
import { setStageStatus, setStageVisible } from "./stage.ts";
import "./MapStage.css";

export interface MapStageProps {
  /** False while a map-less page covers the screen: the map stays alive but hidden and idle. */
  visible: boolean;
  /** Always the bundled outline map, whatever the network does (Welcome and invite). */
  outline?: boolean;
}

/**
 * The one map behind the app. Mount it once, outside any page, so home and (from the
 * detail phase on) the flight page share one WebGL context. MapLibre loads on first mount through a
 * dynamic import; until the style arrives the stage shows `--map-sea`. Pages drive it through
 * map/stage.ts (`setScene`, `setStageFrame`, `refitStage`).
 */
export function MapStage({ visible, outline = false }: MapStageProps) {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setStageVisible(visible);
  }, [visible]);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let cancelled = false;
    let engine: { destroy(): void } | null = null;
    import("./stage-engine.ts")
      .then(({ startStage }) => {
        if (!cancelled) engine = startStage(el, { outline });
      })
      .catch((err) => {
        console.warn("map unavailable", err);
        setStageStatus({ offline: false, unavailable: true });
      });
    return () => {
      cancelled = true;
      engine?.destroy();
    };
  }, [outline]);

  return (
    <div
      ref={host}
      class={visible ? "ms-stage" : "ms-stage ms-stage--hidden"}
      aria-hidden={visible ? undefined : "true"}
    />
  );
}
