import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests",
  testIgnore: "stories/**", // playwright.stories.config.ts
  timeout: 60_000,
  use: { baseURL: "http://localhost:4173/" },
  webServer: { command: "npm run preview", port: 4173, reuseExistingServer: true },
  // Installed Google Chrome (no browser download needed); CI can use `npx playwright install chromium`.
  projects: [{ name: "chrome", use: { browserName: "chromium", channel: process.env.PW_CHANNEL ?? "chrome" } }],
});
