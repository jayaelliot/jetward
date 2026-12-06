/**
 * When "Check now" may run, in seconds: at most once per `minGap` per flight, and only
 * within `window` of departure. One definition for the worker (which enforces it) and the web app
 * (which only mirrors it to show the button); the server stays the judge.
 */
export const CHECK_NOW = { minGap: 15 * 60, window: 6 * 3600 } as const;
