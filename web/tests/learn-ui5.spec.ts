// UI5 acceptance: a tour drives the real Bench, the engines table is what the engines answered,
// and About says what counts as proof and what is in the site.
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { EVIDENCE } from "../src/lib/evidence";

const player = (page: Page) => page.getByRole("region", { name: "Tour" });
const sentence = (page: Page) => page.locator("p.summary");
const button = (page: Page, name: string | RegExp) => player(page).getByRole("button", { name });

async function axe(page: Page, what: string) {
  const r = await new AxeBuilder({ page: page as never }).analyze();
  expect(r.violations.map((v) => `${what}: ${v.id}: ${v.help} (${v.nodes.length})`)).toEqual([]);
}

test("the first tour, from the list to the end", async ({ page }) => {
  await page.goto("./learn");
  await page.getByRole("link", { name: "Why $ is not the end" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Why $ is not the end");
  await expect(page.getByRole("navigation", { name: "Pages" }).locator('[aria-current="page"]')).toHaveText("Learn");
  await expect(sentence(page)).toContainText("Python, Java and PCRE2 match; JavaScript, Go and Rust do not.");
  await expect(button(page, "Back")).toBeDisabled();
  await expect(page.locator("[data-lit]")).toHaveAttribute("data-part", "tests");

  await button(page, "Try it: Remove the newline").click();
  await expect(sentence(page)).toContainText("All 6 engines match");
  await button(page, "Put it back").click();
  await expect(sentence(page)).toContainText("Python, Java and PCRE2 match; JavaScript, Go and Rust do not.");

  for (const [i, part] of ["tests", "lanes", "spectrum", "tests", "flags", "operation"].entries()) {
    await expect(player(page)).toContainText(`Step ${i + 1} of 6`);
    await expect(page.locator("[data-lit]")).toHaveCount(1);
    await expect(page.locator("[data-lit]")).toHaveAttribute("data-part", part);
    // Every engine has an answer of its own: nothing in a tour is a prediction.
    await expect(page.locator("li.lane.pending")).toHaveCount(0);
    await expect(page.locator("li.lane.not-confirmed")).toHaveCount(0);
    if (i < 5) await button(page, "Next").click();
  }
  // The last step says Proved, so the lanes have to.
  await expect(page.locator("li.lane .evidence.proved")).toHaveCount(5);
  await button(page, "Back").click();
  await expect(player(page)).toContainText("Step 5 of 6");
  await button(page, "Next").click();
  await player(page).getByRole("link", { name: "Finish" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Learn");
});

test("a step has an address, and what was edited is in it", async ({ page }) => {
  await page.goto("./learn/dollar?step=4");
  await expect(player(page)).toContainText("Step 4 of 6");
  await expect(sentence(page)).toContainText("No engine matches");
  await page.locator("#regex").fill("^[0-9]+$|x");
  await expect(page).toHaveURL(/step=4#s=1\./);
  await page.reload();
  await expect(page.locator("#regex")).toHaveValue("^[0-9]+$|x");
  await expect(player(page)).toContainText("Step 4 of 6");
  // The other pages take it along.
  await page.getByRole("navigation", { name: "Pages" }).getByRole("link", { name: "Lens" }).click();
  await expect(page.getByRole("textbox", { name: "Regex", exact: true })).toHaveValue("^[0-9]+$|x");
  for (const bad of ["0", "7", "x", "1.5"]) {
    await page.goto(`./learn/dollar?step=${bad}`);
    await expect(player(page)).toContainText("Step 1 of 6");
  }
});

test("on a phone each step brings its part into view, below the player", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("./learn/dollar");
  for (let i = 1; i < 6; i++) {
    await button(page, "Next").click();
    await expect
      .poll(async () => {
        const [bar, part] = [await player(page).boundingBox(), await page.locator("[data-lit]").boundingBox()];
        return part!.y >= bar!.y + bar!.height && part!.y < 844;
      }, { message: `step ${i + 1}` })
      .toBe(true);
  }
});

test("engines: the table, by group, and the notes of the specs", async ({ page }) => {
  await page.goto("./engines");
  const row = (name: RegExp) => page.getByRole("row", { name }).getByRole("cell");
  await expect(row(/^Look-behind \(\?<=a\)b/)).toHaveText(["● Yes", "● Yes", "○ Rejected", "● Yes", "● Yes", "○ Rejected"]);
  await expect(row(/^Intersection/)).toHaveText(["◐ With v", "≠ Other meaning", "≠ Other meaning", "● Yes", "≠ Other meaning", "● Yes"]);
  await expect(page.getByRole("columnheader", { name: "JavaScript V8 14.6" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 3 })).toHaveCount(6);
  await expect(page.locator(".semantics").nth(1)).toContainText("just before a final \\n");
});

test("about: the five levels, no other site, and the licences", async ({ page, baseURL }) => {
  const origins = new Set<string>();
  page.on("request", (r) => origins.add(new URL(r.url()).origin));
  await page.goto("./about");
  for (const e of Object.values(EVIDENCE)) await expect(page.getByText(`${e.means}.`)).toBeVisible();
  await expect(page.getByText("Nothing you type leaves your browser.")).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: /^elkjs 0\.12\.2 EPL-2\.0/ })).toBeVisible();
  await page.getByRole("link", { name: "licence texts" }).click();
  await expect(page).toHaveURL(/licences\.txt$/);
  await expect(page.locator("body")).toContainText("Eclipse Public License - v 2.0");
  expect([...origins]).toEqual([new URL(baseURL!).origin]);
});

test("the pages can be read without JavaScript", async ({ browser, baseURL }) => {
  const page = await (await browser.newContext({ javaScriptEnabled: false, baseURL })).newPage();
  await page.goto("./about");
  await expect(page.getByRole("heading", { name: "What it does not claim" })).toBeVisible();
  await page.goto("./engines");
  await expect(page.getByRole("row")).not.toHaveCount(0);
  await page.goto("./learn/dollar/");
  await expect(player(page)).toContainText("looks like a check for digits");
});

for (const width of [1440, 1024, 390]) {
  test(`layout and accessibility at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    for (const route of ["learn", "learn/dollar", "engines", "about"]) {
      await page.goto(`./${route}`);
      if (route === "learn/dollar") {
        await expect(page.locator(".timing")).toBeVisible();
        await page.waitForTimeout(1400); // let the beams finish drawing
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), `${route}: no horizontal scroll`).toBe(false);
      await page.screenshot({ path: `test-results/ui5-${route.replace("/", "-")}-${width}.png`, fullPage: true });
      await axe(page, `${route} at ${width}px`);
    }
  });
}
