// One axe check and one screenshot per story (spec: Components).
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";

interface Entry {
  id: string;
  type: string;
  title: string;
  name: string;
}
const index = JSON.parse(readFileSync("storybook-static/index.json", "utf8")) as { entries: Record<string, Entry> };

for (const story of Object.values(index.entries).filter((e) => e.type === "story")) {
  test(`${story.title}: ${story.name}`, async ({ page }) => {
    await page.goto(`iframe.html?id=${story.id}&viewMode=story`);
    await expect(page.locator("body")).toHaveClass(/sb-show-main/);
    await expect(page.locator("[data-frame]")).toBeAttached();
    // On the Bench the engines run: the picture is of what they found.
    if (story.title.endsWith("/Bench")) {
      await page.setViewportSize({ width: 1440, height: 900 });
      await expect(page.getByText("Checking")).toHaveCount(0);
    }
    await page.evaluate(() => document.fonts.ready);
    // A story is a part of a page, which has the heading.
    const { violations } = await new AxeBuilder({ page: page as never }).disableRules(["page-has-heading-one"]).analyze();
    expect(violations.map((v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target).join(", ")})`)).toEqual([]);
    await expect(page).toHaveScreenshot(`${story.id}.png`, { fullPage: true, mask: [page.locator(".timing")], maskColor: "white" });
  });
}
