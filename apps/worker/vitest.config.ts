import { readFileSync } from "node:fs";
import path from "node:path";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig(async () => {
  // Real migration files are applied to a fresh D1 in every test file (see test/setup.ts).
  const migrations = await readD1Migrations(path.join(import.meta.dirname, "migrations"));
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: "./wrangler.jsonc" },
        miniflare: {
          bindings: {
            // wrangler.jsonc is the self-host template; the tests run as a local instance.
            ENVIRONMENT: "local",
            APP_ORIGIN: "http://localhost:5173",
            VAPID_PUBLIC_KEY: "REPLACE_WITH_VAPID_PUBLIC_KEY",
            TEST_MIGRATIONS: migrations,
            SHARE_LINK_SECRET: "test-share-secret",
            // The workers pool can't `?raw`-import CSS, so the web tokens reach the tests as a
            // binding (share-page.test.ts compares the share page's tokens with them).
            WEB_TOKENS_CSS: readFileSync(
              path.join(import.meta.dirname, "../web/src/styles/tokens.css"),
              "utf8",
            ),
          },
        },
      }),
    ],
    test: { include: ["test/**/*.test.ts"], setupFiles: ["./test/setup.ts"] },
  };
});
