// The pictures in the README: node scripts/screenshots.mjs, after `npm run build`.
import { chromium } from "@playwright/test";
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const PORT = 4175;
const web = fileURLToPath(new URL("..", import.meta.url));
const images = fileURLToPath(new URL("../../docs/images/", import.meta.url));
const url = `http://localhost:${PORT}/`;
mkdirSync(images, { recursive: true });

const server = spawn("npx", ["vite", "preview", "--port", String(PORT), "--strictPort"], { cwd: web, stdio: "ignore", detached: true });
const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? "chrome" });
try {
  for (let i = 0; i < 50 && !(await fetch(url).catch(() => null))?.ok; i++) await new Promise((r) => setTimeout(r, 200));
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2, reducedMotion: "reduce" });
  await page.goto(url);
  await page.locator(".timing").waitFor();
  await page.keyboard.press("w");
  await page.getByRole("dialog", { name: "Witness" }).waitFor();
  await page.screenshot({ path: `${images}bench.png` });
  await page.keyboard.press("Escape");
  await page.keyboard.press("l");
  await page.getByRole("tab", { name: "Product" }).click();
  await page.locator("svg .node").first().waitFor();
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({ path: `${images}lens.png` });
} finally {
  await browser.close();
  process.kill(-server.pid);
}
