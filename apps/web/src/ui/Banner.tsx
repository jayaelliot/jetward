import type { ComponentChildren } from "preact";
import { IconCircleX, IconInfo, IconTriangleAlert } from "./icons.tsx";
import "./Banner.css";

export interface BannerProps {
  tone: "warn" | "bad" | "neutral";
  title: ComponentChildren;
  children?: ComponentChildren;
  /** Leading icon; defaults to triangle-alert (warn), circle-x (bad) or info (neutral). */
  icon?: ComponentChildren;
  /** One plain action ("Turn on"). */
  action?: { label: string; onClick: () => void } | undefined;
  /** "status" or "alert" when the banner appears in response to something; none when static. */
  role?: "status" | "alert";
  class?: string;
}

const DEFAULT_ICON = {
  warn: () => <IconTriangleAlert />,
  bad: () => <IconCircleX />,
  neutral: () => <IconInfo />,
};

/** Inset card banner in the sheet. */
export function Banner({
  tone,
  title,
  children,
  icon,
  action,
  role,
  class: className,
}: BannerProps) {
  const cls = ["ui-banner", `ui-banner--${tone}`];
  if (className) cls.push(className);
  return (
    <div class={cls.join(" ")} role={role}>
      <span class="ui-banner__icon" aria-hidden="true">
        {icon ?? DEFAULT_ICON[tone]()}
      </span>
      <p class="ui-banner__title">{title}</p>
      {children ? <div class="ui-banner__body">{children}</div> : null}
      {action ? (
        <button type="button" class="ui-banner__action" onClick={action.onClick}>
          {action.label}
        </button>
      ) : null}
    </div>
  );
}
