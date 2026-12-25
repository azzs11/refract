// Stress acceptance: predictions and recorded curves on opening, runs only when asked and ended at
// the budget, and a rewrite only with a proof.
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { encodeHash } from "../src/lib/state/hash";
import { DEFAULT_STATE, normalize, type BenchState } from "../src/lib/state/schema";

const link = (over: Partial<BenchState>) => `./stress#${encodeHash(normalize({ ...DEFAULT_STATE, ...over }))}`;
const WORDS = { flavour: "python", regex: "^(\\w+\\s?)*$", operation: "search" } as const;
const chart = (page: Page) => page.locator(".chart svg");
const engineRow = (page: Page, name: string) => page.getByRole("list", { name: "Engines" }).getByRole("listitem").filter({ has: page.locator("strong", { hasText: name }) });
const regex = (page: Page) => page.getByRole("textbox", { name: "Regex", exact: true });

test("an example opens with predictions and recorded curves, and runs nothing", async ({ page }) => {
  const urls: string[] = [];
  page.on("request", (r) => urls.push(r.url()));
  await page.goto(link(WORDS));
  await expect(page.getByText("JavaScript, Python re and PCRE2: every few characters more can double the time.", { exact: false }).first()).toBeVisible();
  await expect(chart(page).locator(".line")).toHaveCount(6);
  await expect(engineRow(page, "Java").filter({ hasText: "n²" })).toContainText("Recorded on JDK 25.0.5.1");
  await expect(engineRow(page, "Go")).toContainText("Predicted: Linear");
  await expect(page.getByText("Proved for all strings")).toBeVisible();
  expect(urls.filter((u) => u.includes("pyodide"))).toEqual([]);
  const origin = new URL(page.url()).origin;
  expect(urls.filter((u) => !u.startsWith(origin) && !/^(blob|data):/.test(u))).toEqual([]);
  // The table has every point of the chart.
  await page.getByText("The same as text").click();
  expect(await page.locator("details tbody tr").count()).toBe(await chart(page).locator(".marker").count());
});

test("the default regex has nothing to time", async ({ page }) => {
  await page.goto("./stress");
  await expect(page.locator(".empty")).toHaveText(/There is nothing to time/);
  await expect(page.getByRole("button", { name: "Measure in this browser" })).toBeDisabled();
});

test("measuring runs both engines of the browser, within the budget", async ({ page }) => {
  await page.goto(link(WORDS));
  await page.getByRole("button", { name: "Measure in this browser" }).click();
  await expect(page.getByRole("button", { name: "Stop" })).toBeVisible();
  for (const name of ["JavaScript", "Python re", "Rust"]) {
    await expect(engineRow(page, name)).toContainText("Confirmed live", { timeout: 45_000 });
    await expect(engineRow(page, name)).toContainText("Measured as predicted");
  }
  await expect(page.getByRole("button", { name: "Measure in this browser" })).toBeEnabled();
  // The recorded curves of the others stay.
  await expect(chart(page).locator(".line")).toHaveCount(6);
});

test("a measurement can be stopped", async ({ page }) => {
  await page.goto(link(WORDS));
  await page.getByRole("button", { name: "Measure in this browser" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Timing JavaScript" })).toBeVisible();
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(page.getByRole("button", { name: "Measure in this browser" })).toBeEnabled();
  await expect(page.getByRole("alert")).toHaveCount(0);
  // Another regex can be timed after that.
  await page.getByLabel("Example").selectOption({ label: "Trimming spaces" });
  await expect(engineRow(page, "JavaScript")).toContainText("Polynomial, n²");
});

test("the rewrite is one click away and linear", async ({ page }) => {
  await page.goto(link(WORDS));
  const safe = (await page.locator(".new").textContent())!;
  await page.getByRole("button", { name: "Use this regex" }).click();
  await expect(regex(page)).toHaveValue(safe);
  await expect(page.locator(".sentence")).toHaveText(/^No text was found that makes this regex slow/);
  await expect(page.getByText("There is no rewrite to offer")).toBeVisible();
});

test("the axes and the regex are part of the link", async ({ page }) => {
  await page.goto(link(WORDS));
  await expect(chart(page).locator(".line")).toHaveCount(6);
  await page.getByLabel("Logarithmic length").uncheck();
  await regex(page).fill("(a|a)*b");
  await expect(engineRow(page, "JavaScript")).toContainText("Predicted: Exponential");
  await page.waitForTimeout(500); // the link follows with a delay
  await page.reload();
  await expect(regex(page)).toHaveValue("(a|a)*b");
  await expect(page.getByLabel("Logarithmic length")).not.toBeChecked();
  await expect(page.getByLabel("Logarithmic time")).toBeChecked();
});

test("an engine that rejects the regex says so", async ({ page }) => {
  await page.goto(link({ ...WORDS, regex: "(?=a)(a+)+$" }));
  await expect(engineRow(page, "Go")).toContainText("Rejects the regex");
  await expect(engineRow(page, "JavaScript")).toContainText("Exponential");
});

for (const width of [1280, 360]) {
  test(`axe, no sideways scrolling and large targets at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(link(WORDS));
    await expect(chart(page).locator(".line")).toHaveCount(6);
    await expect(page.getByText("Proved for all strings")).toBeVisible();
    await page.getByText("The same as text").click();
    const { violations } = await new AxeBuilder({ page: page as never }).analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(" ")}`)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    const low = await page.locator("main :is(button, select, textarea, summary, .check)").evaluateAll((els) => els.filter((e) => e.getBoundingClientRect().height < 44).map((e) => e.outerHTML.slice(0, 80)));
    expect(low).toEqual([]);
  });
}
