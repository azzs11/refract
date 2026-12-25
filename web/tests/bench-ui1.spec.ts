// UI1 acceptance: state = f(URL). Every action rewrites the hash; a link restores the view;
// bad links are explained; verdicts come from the selectors.
import { expect, test, type Page } from "@playwright/test";
import { encodeHash } from "../src/lib/state/hash";
import { DEFAULT_STATE, normalize } from "../src/lib/state/schema";

const lane = (page: Page, name: string) => page.locator("ol.lanes").getByRole("listitem", { name: new RegExp(`^${name}:`) });
const summary = (page: Page) => page.locator("p.summary");

test("an action rewrites the hash, and a reload restores the view", async ({ page }) => {
  await page.goto("./");
  expect(new URL(page.url()).hash).toBe("");
  await page.getByText("Full match", { exact: true }).click();
  await expect(page).toHaveURL(/#s=1\.[A-Za-z0-9_-]+$/);
  await expect(summary(page)).toContainText("No engine matches; Python, PCRE2 and Rust differ from JavaScript on other strings.");
  await page.reload();
  await expect(page.getByLabel("Full match")).toBeChecked();
  await expect(lane(page, "Go \\(RE2\\)")).toContainText("Same");
  // The test string agrees, but \d also matches other scripts' digits in Python.
  await expect(lane(page, "Python re")).toContainText("Differs on ٠");
  // Back to the default state: back to the clean URL.
  await page.getByText("Search", { exact: true }).click();
  await expect(summary(page)).toContainText("Python, Java and PCRE2 match; JavaScript, Go and Rust do not.");
  expect(new URL(page.url()).hash).toBe("");
});

test("a link opens exactly the state it encodes", async ({ page }) => {
  const s = normalize({ ...DEFAULT_STATE, tests: ["123\n", "123"], engines: ["js", "python", "java"], baseline: "python" });
  await page.goto(`./#${encodeHash(s)}`);
  await expect(page.locator("li.lane")).toHaveCount(3);
  await expect(page.getByRole("textbox", { name: "Test string 2", exact: true })).toHaveValue("123");
  await expect(lane(page, "JavaScript")).toContainText("Differs");
  await expect(lane(page, "Java")).toContainText("Differs on ٠");
  await expect(summary(page)).toContainText("JavaScript differs from Python; Java differs from Python on other strings.");
});

test("the baseline star moves the bends", async ({ page }) => {
  await page.goto("./");
  await page.getByRole("button", { name: "Make Python re the baseline" }).click();
  await expect(lane(page, "JavaScript")).toContainText("Differs");
  await expect(lane(page, "Go \\(RE2\\)")).toContainText("Differs");
  await expect(lane(page, "Java")).toContainText("Differs on ٠");
  await expect(page.locator(".count")).toContainText("5 of 6 engines disagree with Python re");
});

test("test strings are edited with escapes and drawn with glyphs", async ({ page }) => {
  await page.goto("./");
  await expect(page.getByRole("textbox", { name: "Test string 1", exact: true })).toHaveValue("123\\n");
  await page.getByRole("button", { name: "Add" }).click();
  await page.getByRole("textbox", { name: "Test string 2", exact: true }).fill("123");
  await expect(summary(page)).toContainText("Python, Java and PCRE2 differ from JavaScript; Rust differs from JavaScript on other strings.");
  await page.getByRole("button", { name: "Remove test string 2" }).click();
  await page.getByRole("button", { name: "Import" }).click();
  await page.getByLabel("One test string per line").fill("12a\n\\u{0}");
  await page.getByRole("button", { name: "Add these lines" }).click();
  await expect(page.getByRole("textbox", { name: "Test string 3", exact: true })).toHaveValue("\\u{0}");
  await expect(page.locator(".tests .glyph", { hasText: "U+0000" })).toBeVisible();
});

test("an empty regex waits", async ({ page }) => {
  await page.goto("./");
  await page.locator("textarea.editor").first().fill("");
  await expect(summary(page)).toContainText("Waiting for a regex.");
});

test("links that cannot be used are explained, and the default example is shown", async ({ page }) => {
  await page.goto("./#s=9.abc");
  await expect(page.getByRole("alert")).toContainText("newer version of Refract");
  await expect(summary(page)).toContainText("Python, Java and PCRE2 match");
  await page.goto("./#s=1.AAAA");
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("damaged");
});

test("the witness follows the lane you select", async ({ page }) => {
  await page.goto("./");
  await page.getByRole("button", { name: "Differs: show the witness for Java" }).click();
  const drawer = page.getByRole("dialog", { name: "Witness" });
  await expect(drawer).toContainText("Recorded on JDK 25.0.5.1");
  await drawer.getByText("Engine output").first().click();
  await expect(drawer).toContainText("→ true, start 0, end 3");
  await drawer.getByText("Engine output").last().click();
  await expect(drawer).toContainText('/^\\d+$/d.exec("123\\n")');
});
