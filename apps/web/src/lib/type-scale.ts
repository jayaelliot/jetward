/**
 * AX layout switch. On touch devices the root font size is the user's iOS Body size
 * (17 px at the default Large). From xxxLarge (23 px) up, `data-type="ax"` goes on <html> and the
 * layouts that can't grow in place reflow: the rail becomes an inline line, time groups stack,
 * pass fields wrap into 2 columns and tab labels hide.
 */

/** Root font size (px) from which the AX layout applies. */
export const AX_MIN_ROOT_PX = 23;

export function isAxRootSize(px: number): boolean {
  return Number.isFinite(px) && px >= AX_MIN_ROOT_PX;
}

function rootPx(root: HTMLElement): number {
  return Number.parseFloat(getComputedStyle(root).fontSize);
}

/** Set `data-type` once now and again on each resize (Dynamic Type changes fire one in Safari). */
export function installTypeScale(root: HTMLElement = document.documentElement): () => void {
  const apply = () => {
    if (isAxRootSize(rootPx(root))) root.setAttribute("data-type", "ax");
    else root.removeAttribute("data-type");
  };
  apply();
  window.addEventListener("resize", apply);
  return () => window.removeEventListener("resize", apply);
}
