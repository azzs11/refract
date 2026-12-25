// PCRE2 on the Bench: its examples answer from recordings; no part of the engine runs in the browser,
// so any other regex is a prediction and is called one.
import { expect, test, type Page } from "@playwright/test";
import { encodeHash } from "../src/lib/state/hash";
import { DEFAULT_STATE, normalize, type BenchState } from "../src/lib/state/schema";

const link = (page: "" | "stress", over: Partial<BenchState>) => `./${page}#${encodeHash(normalize({ ...DEFAULT_STATE, ...over }))}`;
const lane = (page: Page) => page.getByRole("listitem", { name: /^PCRE2/ }).first();

test("an example answers from its recording", async ({ page }) => {
  await page.goto("./");
  await expect(lane(page)).toContainText("Recorded on PCRE2 10.44");
  await expect(lane(page)).toContainText("Differs");
  // It is no longer listed as planned, and its key works.
  await expect(page.locator(".engine", { hasText: "PCRE2" })).toHaveCount(1);
  await expect(page.locator(".engine.later")).toHaveCount(2);
  await page.keyboard.press("5");
  await expect(lane(page)).toBeHidden();
});

test("any other regex is predicted, and not confirmed", async ({ page }) => {
  // Its optimiser loses this match: the model says so, and the lane says it is the model.
  await page.goto(link("", { flavour: "pcre2", regex: "^.*\\R$", tests: ["a\r"], engines: ["java", "pcre2"], baseline: "java" }));
  await expect(lane(page)).toContainText("Predicted: no match");
  await expect(lane(page)).toContainText("Not confirmed");
  await expect(lane(page)).not.toContainText("Confirmed live");
});

test("its own flags are offered, and stay with it", async ({ page }) => {
  await page.goto(link("", { flavour: "pcre2", regex: "\\w", flags: "a", tests: ["é"], engines: ["python", "pcre2"], baseline: "python" }));
  await expect(lane(page)).toContainText("Predicted: no match");
  await page.locator("details.flags summary").click();
  await expect(page.locator("label.flag", { hasText: "ASCII" })).toContainText("(PCRE2 only)");
  await expect(page.locator("label.flag", { hasText: "ungreedy" })).toContainText("(Go (RE2), PCRE2 and Rust only)");
});

test("a witness can be copied as a PHPUnit test", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("./");
  await expect(lane(page)).toContainText("Recorded on PCRE2 10.44");
  await lane(page).getByRole("button", { name: /Differs/ }).first().click();
  const drawer = page.getByRole("dialog", { name: "Witness" });
  await drawer.getByRole("button", { name: /PHPUnit/ }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain('preg_match("/^\\\\d+\\$/u", "123\\n", $m, PREG_OFFSET_CAPTURE)');
});

test("a curve that contradicts the model says so", async ({ page }) => {
  await page.goto(link("stress", { regex: "\\s+$" }));
  const row = page.getByRole("list", { name: "Engines" }).getByRole("listitem").filter({ has: page.locator("strong", { hasText: "PCRE2" }) });
  await expect(row).toContainText("Predicted: Polynomial, n²");
  await expect(row).toContainText("Not confirmed: linear. This engine is faster here than the model says.");
  await expect(row).toContainText("Recorded on PCRE2 10.44");
  await expect(page.locator(".notes")).toContainText("JavaScript, Python re and Rust run in your browser; Go (RE2), Java and PCRE2 do not.");
});
