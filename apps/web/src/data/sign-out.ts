/**
 * Things to forget when the account changes or signs out. Modules that keep state for the length
 * of a session (outside the data layer) register a reset here, so the data layer never imports
 * page code. A module that was never loaded has nothing to forget.
 */
const resets: Array<() => void> = [];

export function onSignOut(reset: () => void) {
  resets.push(reset);
}

/** Runs every registered reset. One that throws does not stop the others. */
export function runSignOutResets() {
  for (const reset of resets) {
    try {
      reset();
    } catch {
      // Forgetting is best effort.
    }
  }
}
