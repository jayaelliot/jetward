/*
 * The desktop Passport's year sync: which map year a Stamps row
 * toggle leads to. A year chip sets the year directly and never touches the rows, so only row
 * toggles go through here.
 */

/**
 * The map year after the row for `year` was opened (`open`) or closed.
 * - Opening a row sets the year: with several rows open, the last opened wins.
 * - Closing the row of the current year goes back to All (null).
 * - Closing any other row changes nothing.
 */
export function yearAfterToggle(
  current: number | null,
  year: number,
  open: boolean,
): number | null {
  if (open) return year;
  return current === year ? null : current;
}
