// UI3 acceptance: recordings answer without a download, CPython runs in the browser for
// everything else, and the witness drawer and the Spectrum strip show what the engines did.
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { CASES } from "../src/lib/cases";

const lane = (page: Page, name: string) => page.locator("ol.lanes").getByRole("listitem", { name: new RegExp(`^${name}:`) });
const summary = (page: Page) => page.locator("p.summary");
const test1 = (page: Page) => page.getByRole("textbox", { name: "Test string 1", exact: true });
const settled = (page: Page) => expect(page.locator(".timing")).toBeVisible({ timeout: 15_000 });
const LOADS = { timeout: 30_000 };

function pyodideRequests(page: Page): string[] {
  const seen: string[] = [];
  page.on("request", (r) => { if (r.url().includes("/pyodide/")) seen.push(r.url()); });
  return seen;
}

test("the examples need no download, and every one shows a difference", async ({ page }) => {
  const python = pyodideRequests(page);
  await page.goto("./");
  for (const [i, c] of CASES.entries()) {
    await page.getByLabel("Example").selectOption({ label: c.title });
    await expect(page.locator("#regex")).toHaveValue(c.regex);
    await settled(page);
    await expect(page.locator(".count")).not.toContainText("predicted");
    if (c.rejects.length === 0 && c.operation === "search") await expect(page.locator("li.lane.differs"), `${i}`).not.toHaveCount(0);
    for (const f of c.rejects) await expect(lane(page, { js: "JavaScript", python: "Python re", go: "Go \\(RE2\\)", java: "Java", pcre2: "PCRE2", rust: "Rust" }[f])).toContainText("Rejects the regex");
  }
  // The last one: the same text, but not the same groups.
  await expect(lane(page, "Python re")).toContainText("the groups differ on test string 1");
  await page.locator("#regex").fill("mine");
  await expect(page.getByLabel("Example")).toHaveValue("-1");
  expect(python.length).toBe(0);
});

test("Python runs in the browser where nothing was recorded", async ({ page }) => {
  const python = pyodideRequests(page);
  await page.goto("./");
  await page.locator("#regex").fill("(\\w)(x)?");
  await test1(page).fill("é");
  await expect(lane(page, "Python re")).toContainText("CPython 3.14.2, in this browser", LOADS);
  await expect(lane(page, "Python re")).toContainText("Differs");
  await expect(lane(page, "Python re")).toContainText("Confirmed live");
  expect(new Set(python.map((u) => new URL(u).origin))).toEqual(new Set([new URL(page.url()).origin]));
  await page.getByRole("button", { name: "Differs: show the witness for Python re" }).click();
  const drawer = page.getByRole("dialog", { name: "Witness" });
  await expect(drawer).toContainText("Group 1: é at 0–1");
  await expect(drawer).toContainText("Group 2: took no part");
  await drawer.getByText("Engine output").first().click();
  await expect(drawer).toContainText("<re.Match object; span=(0, 1), match='é'>");
  // Go and Java cannot run here.
  await expect(lane(page, "Java")).toContainText("Predicted: no match");
});

test("a slow Python regex is stopped, and Python comes back", async ({ page }) => {
  await page.goto("./");
  await page.locator("#regex").fill("^(a|a)*$");
  await test1(page).fill(`${"a".repeat(40)}!`);
  await expect(lane(page, "Python re")).toContainText(/Stopped after \d+ ms/, LOADS);
  await page.locator("#regex").fill("a!");
  await expect(lane(page, "Python re")).toContainText("Matches 1 of 1 test string", LOADS);
  await expect(lane(page, "Python re")).not.toContainText("Predicted");
});

test("without Python the prediction stays, and says why", async ({ page }) => {
  await page.route("**/pyodide/**", (r) => r.abort());
  await page.goto("./");
  await page.locator("#regex").fill("\\w!");
  await expect(lane(page, "Python re")).toContainText("The engine could not run", LOADS);
  await expect(lane(page, "Python re")).toContainText("Predicted: no match");
});

test("the Spectrum strip lines the engines up", async ({ page }) => {
  await page.goto("./");
  await page.getByLabel("Example").selectOption({ label: "[[:alpha:]] is not a POSIX class everywhere" });
  await settled(page);
  const strip = page.getByRole("region", { name: "Spectrum" });
  await expect(strip.getByRole("listitem")).toHaveCount(18);
  await expect(strip.getByRole("listitem", { name: "Go (RE2): match from 0 to 3, differs from the baseline" })).toBeVisible();
  await strip.getByLabel("Only rows that differ").check();
  await expect(strip.getByRole("listitem")).toHaveCount(8);
  await strip.getByLabel("Only rows that differ").uncheck();
  // The same character is at the same place in every row, matched or not, with a badge or not.
  await page.locator("#regex").fill("(b\\t)(c+)");
  await test1(page).fill("ab\\tccd😀");
  await expect(strip.getByRole("listitem", { name: /^Python re: match from 1 to 5, group 1/ })).toBeVisible(LOADS);
  const last = await strip.locator(".strip").first().locator(".text").evaluateAll((rows) => rows.map((row) => {
    const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
    let node: Node | null = null;
    while (walker.nextNode()) if (walker.currentNode.textContent!.includes("😀")) node = walker.currentNode;
    const range = document.createRange();
    range.setStart(node!, node!.textContent!.indexOf("😀"));
    range.setEnd(node!, node!.textContent!.length);
    return Math.round(range.getBoundingClientRect().left * 2) / 2;
  }));
  expect(new Set(last).size).toBe(1);
  // Hovering a lane lights its rows, and the reverse.
  await strip.getByRole("listitem", { name: /^Java/ }).first().hover();
  await expect(page.locator("li.lane.highlighted")).toHaveAttribute("aria-label", /^Java/);
  await lane(page, "JavaScript").hover();
  await expect(strip.locator("li.hovered").first()).toHaveAttribute("aria-label", /^JavaScript/);
  await strip.locator(".match").first().hover();
  await expect(strip.locator(".strip").first().locator(".lit")).not.toHaveCount(0);
});

test("a witness can be copied as a test and as an issue", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
  await page.goto("./");
  await page.getByRole("button", { name: "Differs: show the witness for Python re" }).click();
  await page.getByRole("button", { name: "Copy as pytest test" }).click();
  expect(await clipboard()).toContain('m = re.search("^\\\\d+$", "123\\n")');
  await page.getByRole("button", { name: "Copy as issue text" }).click();
  expect(await clipboard()).toContain("**Python re** (CPython 3.15.2): matches");
});

for (const width of [1440, 390]) {
  test(`strip and groups at ${width} px: layout and accessibility`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("./");
    await page.getByLabel("Example").selectOption({ label: "Groups inside a loop" });
    await settled(page);
    await page.waitForTimeout(1400);
    if (width > 1023) {
      const undrawn = await page.locator(".prism .ray").evaluateAll((rays) => rays.map((r) => getComputedStyle(r).strokeDashoffset));
      expect(undrawn).toEqual(["0px", "0px", "0px", "0px", "0px", "0px"]);
      await page.screenshot({ path: "test-results/ui3-view-1440.png" });
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
    const r = await new AxeBuilder({ page: page as never }).analyze();
    expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(" ")}`)).toEqual([]);
    await page.screenshot({ path: `test-results/ui3-groups-${width}.png`, fullPage: true });
  });
}
