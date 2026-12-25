// The pictures in the README: node scripts/screenshots.mjs, after `npm run build`.
import { chromium } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { withPreview } from "./preview.mjs";

const PORT = 4175;
const images = fileURLToPath(new URL("../../docs/images/", import.meta.url));
mkdirSync(images, { recursive: true });

await withPreview(PORT, async (url) => {
  const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? "chrome" });
  try {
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
    await page.goto(`${url}stress`);
    await page.getByLabel("Example").selectOption({ label: "Words with optional spaces" });
    await page.locator(".chart .line").nth(3).waitFor();
    await page.screenshot({ path: `${images}stress.png` });
  } finally {
    await browser.close();
  }
});
