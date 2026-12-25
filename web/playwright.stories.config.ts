import { defineConfig } from "@playwright/test";

/** Run by scripts/test-stories.sh. */
export default defineConfig({
  testDir: "tests/stories",
  outputDir: "test-results/stories",
  snapshotPathTemplate: "{testDir}/screenshots/{arg}{ext}",
  fullyParallel: true,
  workers: 4,
  use: { baseURL: "http://localhost:6007/", viewport: { width: 1000, height: 700 }, contextOptions: { reducedMotion: "reduce" } },
  webServer: { command: "node scripts/serve.mjs storybook-static 6007", port: 6007 },
  // The machines differ a little in how they smooth an edge.
  expect: { toHaveScreenshot: { maxDiffPixels: 20, threshold: 0.2 } },
});
