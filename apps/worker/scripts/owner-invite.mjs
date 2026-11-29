#!/usr/bin/env node
// Creates the very first invite (kind 'owner') in an EMPTY database and prints the link.
// Usage (from apps/worker): node scripts/owner-invite.mjs <local|staging|production> <https://app-origin>
// `local` writes to the local D1 (wrangler.jsonc); staging/production write to that environment of
// the deployment config wrangler.production.jsonc (see docs/self-hosting.md).
// The token is printed once and only its SHA-256 is stored. Single use, 7 days.
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";

const [envName, origin] = process.argv.slice(2);
if (!["local", "staging", "production"].includes(envName ?? "") || !origin?.startsWith("http")) {
  console.error(
    "usage: node scripts/owner-invite.mjs <local|staging|production> <https://app-origin>",
  );
  process.exit(1);
}
const b64u = (buf) =>
  buf.toString("base64").replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
const token = b64u(randomBytes(16));
const hash = b64u(createHash("sha256").update(token).digest());
const id = b64u(randomBytes(12));
const now = Math.floor(Date.now() / 1000);
const sql = `INSERT INTO invite (id, token_hash, kind, created_by, expires_at, created_at)
  SELECT '${id}', '${hash}', 'owner', NULL, ${now + 7 * 86400}, ${now}
  WHERE NOT EXISTS (SELECT 1 FROM user);`;
const args = ["exec", "wrangler", "d1", "execute", "DB", "--command", sql];
const target =
  envName === "local"
    ? ["--local"]
    : ["--remote", "--config", "wrangler.production.jsonc", "--env", envName];
args.push(...target);
execFileSync("pnpm", args, { stdio: ["ignore", "ignore", "inherit"] });
// The INSERT is a no-op when users exist, so check that this invite really landed before printing a link.
const check = execFileSync(
  "pnpm",
  [
    "exec",
    "wrangler",
    "d1",
    "execute",
    "DB",
    "--command",
    `SELECT COUNT(*) AS n FROM invite WHERE token_hash = '${hash}';`,
    "--json",
    ...target,
  ],
  { stdio: ["ignore", "pipe", "inherit"], encoding: "utf8" },
);
const start = check.indexOf("[");
let created = false;
try {
  const parsed = JSON.parse(check.slice(start));
  created = Number(parsed?.[0]?.results?.[0]?.n) > 0;
} catch {
  console.error("Could not read the invite check result; not printing a link.");
  process.exit(1);
}
if (!created) {
  console.error("no invite created (users already exist)");
  process.exit(1);
}
console.log(`Owner invite: ${origin}/invite/${token}`);
