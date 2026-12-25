// UI2 acceptance: the core runs as you type, JavaScript runs on this browser's engine, and the
// page never claims more than was shown.
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const lane = (page: Page, name: string) => page.locator("ol.lanes").getByRole("listitem", { name: new RegExp(`^${name}:`) });
const summary = (page: Page) => page.locator("p.summary");
const regex = (page: Page) => page.locator("#regex");
const settled = (page: Page) => expect(page.locator(".timing")).toBeVisible({ timeout: 15_000 });

test("any regex is analysed, not only the example", async ({ page }) => {
  await page.goto("./");
  await settled(page);
  await regex(page).fill("\\w+");
  await page.getByRole("textbox", { name: "Test string 1", exact: true }).fill("é");
  // \w is Unicode in Python, PCRE2 and Rust, ASCII in the others.
  await expect(summary(page)).toContainText("Python, PCRE2 and Rust match; JavaScript, Go and Java do not.");
  await expect(lane(page, "JavaScript")).toContainText("Confirmed live");
  await expect(lane(page, "Java")).toContainText("Predicted: no match");
  // No ^ here, so both automaton constructions could prove it.
  await expect(lane(page, "Go \\(RE2\\)")).toContainText("Proved for all strings");
});

test("a difference the test strings miss is offered as a test string", async ({ page }) => {
  await page.goto("./");
  await page.getByRole("textbox", { name: "Test string 1", exact: true }).fill("123");
  await expect(summary(page)).toContainText("All 6 engines match; Python, Java, PCRE2 and Rust differ from JavaScript on other strings.");
  await expect(lane(page, "Python re")).toContainText("Differs on ٠");
  await page.getByRole("button", { name: "Add the string on which Python re differs" }).click();
  await expect(page.getByRole("textbox", { name: "Test string 2", exact: true })).toHaveValue("٠");
  await expect(lane(page, "Python re")).toContainText("Matches 2 of 2 test strings");
  await page.locator("body").click({ position: { x: 5, y: 200 } });
  await page.keyboard.press("w");
  await expect(page.getByRole("dialog", { name: "Witness" })).toContainText("Shortest witness");
});

test("a syntax error is marked where it is, and engines that reject the regex say so", async ({ page }) => {
  await page.goto("./");
  await regex(page).fill("ab(?=c");
  await expect(page.locator("#regex-problem")).toContainText("Python re rejects this");
  await expect(regex(page)).toHaveAttribute("aria-invalid", "true");
  await expect(page.locator("#regex-problem mark")).toHaveText(/^\(/);
  const r = await new AxeBuilder({ page: page as never }).analyze();
  expect(r.violations.map((v) => v.id)).toEqual([]);
  await regex(page).fill("ab(?=c)");
  await expect(page.locator("#regex-problem")).toBeHidden();
  await expect(lane(page, "Go \\(RE2\\)")).toContainText("Predicted to reject the regex");
  await expect(summary(page)).toContainText("Go and Rust reject the regex");
});

test("a regex that backtracks for ever is stopped, and the page stays usable", async ({ page }) => {
  await page.goto("./");
  await page.getByRole("textbox", { name: "Test string 1", exact: true }).fill(`${"a".repeat(40)}!`);
  await regex(page).fill("^(a|a)*$");
  await expect(lane(page, "JavaScript")).toContainText(/Stopped after \d+ ms/, { timeout: 15_000 });
  await regex(page).fill("a!");
  await expect(lane(page, "JavaScript")).toContainText("Confirmed live");
});

test("typing cancels: the lanes never show an older regex's verdict", async ({ page }) => {
  await page.goto("./");
  await settled(page);
  await regex(page).pressSequentially("x", { delay: 0 });
  await expect(lane(page, "JavaScript")).toContainText("Checking");
  // Enter does not wait for the pause and adds no line.
  await regex(page).press("Enter");
  await expect(regex(page)).toHaveValue("^\\d+$x");
  await expect(summary(page)).toContainText("No engine matches.");
});

test("match at start is its own operation", async ({ page }) => {
  await page.goto("./");
  await regex(page).fill("\\d+");
  await page.getByRole("textbox", { name: "Test string 1", exact: true }).fill("x1");
  await expect(summary(page)).toContainText("All 6 engines match; Python, PCRE2 and Rust differ from JavaScript on other strings.");
  await page.getByText("Match at start", { exact: true }).click();
  await expect(summary(page)).toContainText("No engine matches; Python, PCRE2 and Rust differ from JavaScript on other strings.");
});

test("flags say which engines they reach", async ({ page }) => {
  await page.goto("./");
  await page.locator("details.flags summary").click();
  await expect(page.locator("label.flag", { hasText: "verbose" })).toContainText("(Python re, Java, PCRE2 and Rust only)");
  await regex(page).fill("ABC");
  await page.getByRole("textbox", { name: "Test string 1", exact: true }).fill("abc");
  await expect(summary(page)).toContainText("No engine matches.");
  await page.locator("label.flag", { hasText: "ignore case" }).click();
  await expect(summary(page)).toContainText("All 6 engines match.");
});
