import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    // Vitest blanks CSS by default; tokens.test.ts reads tokens.css?raw to check contrast.
    css: { include: [/styles\/tokens\.css/] },
  },
});
