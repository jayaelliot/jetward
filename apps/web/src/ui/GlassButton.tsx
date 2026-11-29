import type { ButtonHTMLAttributes, ComponentChildren } from "preact";
import { useRef } from "preact/hooks";
import "./glass.css";
import "./GlassButton.css";
import { useLiquidGlass } from "./use-liquid-glass.ts";
import { useRimGlass } from "./use-rim-glass.ts";

type ButtonAttrs = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "size" | "label" | "icon">;

export interface GlassButtonProps extends ButtonAttrs {
  /** Required: the button shows only an icon. */
  label: string;
  /** The icon at its fixed size: 20 for map buttons, 26 (stroke 2.4) for the add button. */
  icon: ComponentChildren;
  /** "lg" is the 62 px add button. */
  size?: "md" | "lg";
  /** Accent glyph (the add button's plus). */
  accent?: boolean;
  /**
   * The button floats directly over the map canvas, so it can refract it with WebGL; the CSS glass
   * stays as the fallback. Not for buttons over sheet content (a shader cannot see behind those).
   */
  overMap?: boolean;
  /**
   * Draw the glass's edge light with a WebGL overlay (the add button, which floats over the
   * sheet). The CSS glass keeps the fill, blur and shadow and is the fallback. Not with `overMap`:
   * those buttons draw their own rim.
   */
  rim?: boolean;
}

/** A round glass control floating over the map. Icon-only, so it needs `label`. */
export function GlassButton({
  label,
  icon,
  size = "md",
  accent = false,
  overMap = false,
  rim = false,
  class: className,
  type = "button",
  ...rest
}: GlassButtonProps) {
  const btn = useRef<HTMLButtonElement>(null);
  const gl = useRef<HTMLCanvasElement>(null);
  const refracting = useLiquidGlass(btn, gl, overMap);
  const withRim = rim && !overMap;
  const rimCanvas = useRef<HTMLCanvasElement>(null);
  const rimmed = useRimGlass(btn, rimCanvas, null, withRim);
  const cls = ["ui-glassbtn", "ui-glass"];
  if (size === "lg") cls.push("ui-glassbtn--lg");
  if (accent) cls.push("ui-glassbtn--accent");
  if (refracting) cls.push("is-gl");
  if (rimmed) cls.push("is-rim");
  if (className) cls.push(String(className));
  return (
    <button {...rest} ref={btn} type={type} class={cls.join(" ")} aria-label={label}>
      {overMap ? (
        // biome-ignore lint/a11y/noAriaHiddenOnFocusable: a canvas is not focusable; the rule misreads it
        <canvas ref={gl} class="ui-glassbtn__gl" aria-hidden="true" />
      ) : null}
      {withRim ? (
        // biome-ignore lint/a11y/noAriaHiddenOnFocusable: a canvas is not focusable; the rule misreads it
        <canvas ref={rimCanvas} class="ui-glassbtn__gl" aria-hidden="true" />
      ) : null}
      {overMap || withRim ? <span class="ui-glassbtn__icon">{icon}</span> : icon}
    </button>
  );
}
