/**
 * The demo seed writes fake users and flights. It must only ever touch the LOCAL D1 database, so
 * the command line is checked here, before anything runs: anything that could point wrangler at a
 * deployed database is refused, and so is every flag this script does not know.
 *
 * Pure (no I/O) so a test can drive it. Imported by scripts/demo-seed.ts.
 */

/** Thrown for a command line that is not a plain local run. The message is printed as is. */
export class SeedRefusal extends Error {}

export interface SeedArgs {
  /** `--persist-to <dir>`: where the local D1 state lives (default: wrangler's own). */
  persistTo: string | null;
  /** `--now <epoch seconds>`: the clock the demo is built around (default: the real time). */
  now: number | null;
  /** `--print`: write the SQL to stdout and touch no database at all. */
  print: boolean;
}

/** Flags that would aim wrangler at something other than the local database. */
const REMOTE_FLAGS = new Set([
  "--remote",
  "--preview",
  "--env",
  "-e",
  "--config",
  "-c",
  "--database-id",
  "--account-id",
  "--binding",
  "--database",
]);

const flagName = (arg: string) => (arg.startsWith("--") ? (arg.split("=")[0] ?? arg) : arg);

/**
 * Parses the command line of `pnpm demo:seed`. Only local runs are allowed: `--local` is accepted
 * (it is the default), and a few flags that cannot leave the machine. Throws SeedRefusal for
 * anything else.
 */
export function parseSeedArgs(argv: readonly string[]): SeedArgs {
  const out: SeedArgs = { persistTo: null, now: null, print: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? "";
    const name = flagName(arg);
    if (REMOTE_FLAGS.has(name)) {
      throw new SeedRefusal(
        `Refusing to run: ${name} would point the seed at a deployed database. ` +
          "The demo seed only writes to the local D1 database (apps/worker/.wrangler).",
      );
    }
    const value = () => {
      if (arg.includes("=")) return arg.slice(arg.indexOf("=") + 1);
      i += 1;
      const next = argv[i];
      if (next === undefined || next.startsWith("-")) {
        throw new SeedRefusal(`${name} needs a value.`);
      }
      return next;
    };
    switch (name) {
      case "--local":
        break;
      case "--print":
        out.print = true;
        break;
      case "--persist-to": {
        const dir = value();
        if (dir === "") throw new SeedRefusal("--persist-to needs a directory.");
        out.persistTo = dir;
        break;
      }
      case "--now": {
        const n = Number(value());
        if (!Number.isInteger(n) || n < 1_000_000_000) {
          throw new SeedRefusal("--now must be a Unix time in whole seconds.");
        }
        out.now = n;
        break;
      }
      default:
        throw new SeedRefusal(
          `Refusing to run: unknown argument "${arg}". ` +
            "Allowed: --local, --persist-to <dir>, --now <epoch seconds>, --print.",
        );
    }
  }
  return out;
}
