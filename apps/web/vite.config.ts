import { execSync } from "node:child_process";
import preact from "@preact/preset-vite";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

/** "0.0.0 (a020eb0)": shown in Settings › About, so a stale installed app is easy to spot. */
function appVersion(): string {
  const base = process.env.npm_package_version ?? "dev";
  try {
    const hash = execSync("git rev-parse --short HEAD", { stdio: ["ignore", "pipe", "ignore"] })
      .toString()
      .trim();
    return hash ? `${base} (${hash})` : base;
  } catch {
    return base;
  }
}

export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify(appVersion()) },
  plugins: [
    preact(),
    VitePWA({
      strategies: "injectManifest",
      srcDir: "src",
      filename: "sw.ts",
      registerType: "autoUpdate",
      // The icons are copied from public/ by Vite; precache them so the install is complete offline.
      injectManifest: {
        // json: the bundled world map (public/map/land-110m.json) and /ref/airports.json, runways.json, navaids.json and gates.json.
        globPatterns: ["**/*.{js,css,html,json,png,svg,webmanifest,woff2}"],
        // The online basemap style stays a network fetch: offline it fails fast and the app uses the bundled outline map.
        globIgnores: ["map/positron-style.json"],
        // The lazy MapLibre chunks are ~1.1 MB; keep them under this so the map works offline.
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
      },
      manifest: {
        name: "Jetward",
        short_name: "Jetward",
        description: "A private flight tracker for a few friends.",
        start_url: "/",
        scope: "/",
        display: "standalone",
        // The light canvas (--canvas). iOS paints the strips it keeps from the page (status bar,
        // home indicator; WebKit bug 301994) from these and the page background, so a dark
        // leftover here showed as a black bar under the tab bar. Read at install time.
        background_color: "#f2f2f7",
        theme_color: "#f2f2f7",
        icons: [
          { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
          { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
          { src: "/apple-touch-icon.png", sizes: "180x180", type: "image/png", purpose: "any" },
          {
            src: "/icon-maskable-512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
          },
        ],
      },
    }),
  ],
  // Trailing slashes matter: a bare "/s" prefix would also catch "/src/...".
  server: { proxy: { "/api/": "http://localhost:8787", "/s/": "http://localhost:8787" } },
});
