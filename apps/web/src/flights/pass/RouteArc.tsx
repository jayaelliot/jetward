import type { RefObject } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { PLANE_PATH } from "../../ui/plane-path.ts";
import { type Arc, routeArc } from "./arc.ts";

export interface RouteArcProps {
  /** The codes row: its `[data-end] .bp-iata` elements give the arc its two ends. */
  codes: RefObject<HTMLElement | null>;
  /** Share flown, 0–1. */
  progress: number;
  /** Show the plane (only while airborne). */
  plane: boolean;
}

/**
 * The route arc on the pass: its own 34 px row, from the centre of one IATA code to
 * the other's (measured with a ResizeObserver). Dotted where still to fly, solid accent where
 * flown, with the plane at the tip while airborne. Decorative: the times say the same in words.
 */
export function RouteArc({ codes, progress, plane }: RouteArcProps) {
  const svg = useRef<SVGSVGElement>(null);
  const [geo, setGeo] = useState<{ w: number; h: number; arc: Arc } | null>(null);

  useLayoutEffect(() => {
    const el = svg.current;
    const host = codes.current;
    if (!el || !host) return;
    const measure = () => {
      const box = el.getBoundingClientRect();
      const a = host.querySelector('[data-end="from"] .bp-iata')?.getBoundingClientRect();
      const b = host.querySelector('[data-end="to"] .bp-iata')?.getBoundingClientRect();
      if (!box.width || !a || !b) return;
      const x0 = a.left + a.width / 2 - box.left;
      const x1 = b.left + b.width / 2 - box.left;
      setGeo((prev) =>
        prev &&
        Math.abs(prev.w - box.width) < 0.5 &&
        Math.abs(prev.arc.a.x - x0) < 0.5 &&
        Math.abs(prev.arc.b.x - x1) < 0.5
          ? prev
          : { w: box.width, h: box.height, arc: routeArc(x0, x1, box.height) },
      );
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    ro.observe(host);
    return () => ro.disconnect();
  }, []);

  if (!geo) return <svg ref={svg} class="bp-arc" aria-hidden="true" focusable="false" />;
  const { arc } = geo;
  const t = Math.max(0, Math.min(1, progress));
  const tip = arc.at(t);
  return (
    <svg
      ref={svg}
      class="bp-arc"
      viewBox={`0 0 ${geo.w.toFixed(1)} ${geo.h}`}
      aria-hidden="true"
      focusable="false"
    >
      <path class="bp-arc__todo" d={arc.d} />
      {t > 0 ? (
        <path
          class="bp-arc__done"
          d={arc.d}
          style={{ strokeDasharray: `${(arc.length * t).toFixed(1)} ${arc.length.toFixed(1)}` }}
        />
      ) : null}
      <circle class="bp-arc__dot" cx={arc.a.x.toFixed(1)} cy={arc.a.y} r="3.5" />
      <circle class="bp-arc__dot" cx={arc.b.x.toFixed(1)} cy={arc.b.y} r="3.5" />
      {plane && t > 0 && t < 1 ? (
        <g
          class="bp-arc__plane"
          transform={`translate(${tip.x.toFixed(1)} ${tip.y.toFixed(1)}) rotate(${tip.deg.toFixed(1)})`}
        >
          <path d={PLANE_PATH} transform="translate(-9 -9) scale(0.75)" />
        </g>
      ) : null}
    </svg>
  );
}
