// Rust on the Bench: the real regex crate runs in the browser, and is fetched only when needed.
import { expect, test, type Page } from "@playwright/test";
import { encodeHash } from "../src/lib/state/hash";
import { DEFAULT_STATE, normalize, type BenchState } from "../src/lib/state/schema";

const link = (over: Partial<BenchState>) => `./#${encodeHash(normalize({ ...DEFAULT_STATE, ...over }))}`;
const lane = (page: Page) => page.getByRole("listitem", { name: /^Rust/ }).first();
function downloads(page: Page) {
  const urls: string[] = [];
  page.on("request", (r) => { if (r.url().includes("rust_runner")) urls.push(r.url()); });
  return urls;
}

test("an example answers from its recording, without the download", async ({ page }) => {
  const urls = downloads(page);
  await page.goto("./", { waitUntil: "networkidle" });
  await expect(lane(page)).toContainText("Recorded on regex 1.13.2");
  expect(urls).toEqual([]);
  // It is no longer listed as planned, and its key works.
  await expect(page.locator(".engine", { hasText: "Rust" })).toHaveCount(1);
  await page.keyboard.press("6");
  await expect(lane(page)).toBeHidden();
});

test("any other regex runs on the real engine", async ({ page }) => {
  const urls = downloads(page);
  // Nested class: only Rust and Java read it so. The span counts characters, not bytes.
  await page.goto(link({ flavour: "rust", regex: "[x[é]]+$", tests: ["😀éx"], engines: ["js", "rust"], baseline: "js" }));
  await expect(lane(page)).toContainText("Confirmed live", { timeout: 20_000 });
  await expect(lane(page)).toContainText("regex 1.13.2, in this browser");
  await expect(lane(page)).toContainText("Differs");
  expect(urls.length).toBeGreaterThan(0);
  await page.keyboard.press("w");
  await expect(page.getByRole("dialog", { name: "Witness" })).toContainText("Some(Match { start: 4, end: 7");
});

test("a regex that Rust rejects is rejected in its own words", async ({ page }) => {
  await page.goto(link({ regex: "(?=q)q7", tests: ["q7"], engines: ["js", "rust"] }));
  await expect(lane(page)).toContainText("look-around, including look-ahead and look-behind, is not supported", { timeout: 20_000 });
});
