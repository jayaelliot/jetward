// Fills the LOCAL D1 database with the synthetic demo dataset (fictional traveller and friends).
//
//   pnpm demo:seed                 (from the repo root)
//   pnpm demo:seed --print         (write the SQL to stdout, touch nothing)
//   pnpm demo:seed --now 1795953600   (build the demo around a fixed clock)
//   pnpm demo:seed --persist-to <dir> (use another local state directory)
//
// Apply the migrations first: `pnpm --filter @jetward/worker db:migrate:local`. Then start the
// local fake-provider entry (`pnpm --filter @jetward/worker dev:fake`) and open
// /api/dev/login?name=Ada to sign in as the demo traveller.
//
// This only ever runs `wrangler d1 execute --local`. Any argument that could aim it at a deployed
// database (--remote, --env, --config, ...) is refused before anything runs (dev/demo-seed-guard.ts).
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildDemoSeed, renderSql } from "../dev/demo-seed.ts";
import { parseSeedArgs, SeedRefusal } from "../dev/demo-seed-guard.ts";

function main(): number {
  let args: ReturnType<typeof parseSeedArgs>;
  try {
    args = parseSeedArgs(process.argv.slice(2));
  } catch (e) {
    if (e instanceof SeedRefusal) {
      console.error(e.message);
      return 2;
    }
    throw e;
  }
  const now = args.now ?? Math.floor(Date.now() / 60_000) * 60;
  const statements = buildDemoSeed(now);
  const sql = renderSql(statements);
  if (args.print) {
    process.stdout.write(sql);
    return 0;
  }
  const dir = mkdtempSync(join(tmpdir(), "jetward-demo-seed-"));
  const file = join(dir, "demo-seed.sql");
  try {
    writeFileSync(file, sql);
    const wrangler = [
      "d1",
      "execute",
      "DB",
      "--local",
      "--config",
      "wrangler.jsonc",
      "--file",
      file,
      ...(args.persistTo ? ["--persist-to", args.persistTo] : []),
    ];
    // wrangler prints one long JSON result per statement; keep it quiet unless the run fails.
    const run = spawnSync("wrangler", wrangler, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    if (run.error) {
      console.error(`Could not run wrangler: ${run.error.message}`);
      return 1;
    }
    if (run.status !== 0) {
      process.stdout.write(run.stdout ?? "");
      process.stderr.write(run.stderr ?? "");
      return run.status ?? 1;
    }
    const tables = new Set(statements.map((st) => st.table)).size;
    console.log(
      `Seeded the local database: ${statements.length} statements across ${tables} tables. Sign in as Ada at /api/dev/login?name=Ada.`,
    );
    return 0;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

process.exit(main());
