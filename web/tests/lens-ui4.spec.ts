// UI4 acceptance: the Lens draws the regex as a tree, an NFA, a DFA or a product, follows a
// string through it, and shares the Bench's state.
import AxeBuilder from "@axe-core/playwright";
import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { encodeHash } from "../src/lib/state/hash";
import { DEFAULT_STATE, normalize, type BenchState } from "../src/lib/state/schema";

const link = (over: Partial<BenchState>) => `./lens#${encodeHash(normalize({ ...DEFAULT_STATE, ...over }))}`;
const lens = (over: Partial<BenchState["lens"]>) => ({ ...DEFAULT_STATE.lens, ...over });
const picture = (page: Page, name: RegExp) => page.getByRole("img", { name });
const caption = (page: Page) => page.locator("p.caption");
const regex = (page: Page) => page.getByRole("textbox", { name: "Regex", exact: true });

test("the witness opens in the Lens, on the way it takes", async ({ page }) => {
  await page.goto("./");
  await expect(page.locator(".timing")).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press("w");
  await page.getByRole("dialog", { name: "Witness" }).getByRole("button", { name: "Open in Lens" }).click();
  await expect(page).toHaveURL(/\/lens#s=1\./);
  await expect(page.getByRole("tab", { name: "Product" })).toHaveAttribute("aria-selected", "true");
  await expect(picture(page, /^Product of Python re and JavaScript: \d+ states/)).toBeVisible();
  await expect(caption(page)).toHaveText(/The text ends here: Python re matches, JavaScript does not match\.$/);
  await expect(page.locator(".path.on")).toHaveCount(1);
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Bench" })).toBeAttached();
  await expect(page.locator("#regex")).toHaveValue("^\\d+$");
});

test("pages carry the state along, by key and by link", async ({ page }) => {
  await page.goto("./");
  await expect(page.locator(".timing")).toBeVisible();
  await page.locator("#regex").fill("(a|b)*c");
  await page.keyboard.press("Tab");
  await page.locator("h1").click({ force: true });
  await page.keyboard.press("l");
  await expect(regex(page)).toHaveValue("(a|b)*c");
  await regex(page).fill("(a|b)*d");
  await page.getByRole("navigation", { name: "Pages" }).getByRole("link", { name: "Bench" }).click();
  await expect(page.locator("#regex")).toHaveValue("(a|b)*d");
  // From the keyboard too, where no pointer touches the link.
  await page.getByRole("navigation", { name: "Pages" }).getByRole("link", { name: "Lens" }).focus();
  await page.keyboard.press("Enter");
  await expect(regex(page)).toHaveValue("(a|b)*d");
  await expect(page.getByRole("navigation", { name: "Pages" }).locator('[aria-current="page"]')).toHaveText("Lens");
});

test("the stepper names the derivative at each step and stops at the end", async ({ page }) => {
  await page.clock.install();
  await page.goto(link({ regex: "(a|b)*c", operation: "full", tests: ["abc"] }));
  await expect(picture(page, /^Minimal DFA of JavaScript: 2 states and 2 edges/)).toBeVisible();
  await expect(caption(page)).toHaveText("Derivative of [ab]*c by c: ε. The text ends here: match.");
  await expect(page.getByText("ε is the empty string.")).toBeVisible();
  const at = page.locator(".count");
  await page.getByRole("button", { name: "Previous" }).click();
  await expect(caption(page)).toHaveText("Derivative of [ab]*c by b: [ab]*c. If the text ended here: no match.");
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByRole("button", { name: "Play" }).click();
  await expect(at).toHaveText("Step 0 of 3");
  await page.clock.runFor(1000);
  await expect(at).toHaveText("Step 1 of 3");
  await page.clock.runFor(2000);
  await expect(at).toHaveText("Step 3 of 3");
  await expect(page.getByRole("button", { name: "Play" })).toBeVisible();
  await page.clock.runFor(5000);
  await expect(at).toHaveText("Step 3 of 3");
});

test("the four pictures, by arrow key", async ({ page }) => {
  await page.goto(link({ regex: "^\\w+$", tests: ["é"] }));
  await expect(picture(page, /^Minimal DFA/)).toBeVisible();
  await page.getByRole("tab", { name: "DFA", exact: true }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(picture(page, /^Product/)).toBeVisible();
  // The edge says which set of which language, not a list of code points.
  await expect(page.locator("text.label", { hasText: "\\w of Python" }).first()).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(picture(page, /^Parse tree of JavaScript: \d+ nodes/)).toBeVisible();
  await page.locator("g.node", { hasText: "1 or more" }).hover();
  await expect(page.locator("mark")).toHaveText("\\w+");
  await page.keyboard.press("End");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await expect(picture(page, /^Thompson NFA/)).toBeVisible();
  await expect(page.locator("text.label", { hasText: "at the start" })).toBeVisible();
  await expect(caption(page)).toContainText("Read é (U+00E9): in state");
});

test("equal engines: a product without a path", async ({ page }) => {
  await page.goto(link({ regex: "a+", lens: lens({ mode: "product", engine: "go", against: "java" }) }));
  await expect(picture(page, /The two models match the same strings\.$/)).toBeVisible();
  await expect(page.getByText("No string tells the two apart")).toBeVisible();
  await page.getByLabel("String to follow").selectOption({ label: "123\\n" });
  await expect(caption(page)).toContainText("both do not match");
});

test("it says why there is no picture, and recovers", async ({ page }) => {
  await page.goto(link({ regex: "(?=a)", lens: lens({ mode: "product", engine: "js", against: "go" }) }));
  await expect(page.getByRole("alert")).toContainText("Go (RE2) rejects the regex");
  await regex(page).fill("(a)\\1");
  await page.getByRole("tab", { name: "DFA", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("No automaton of this kind");
  await page.getByRole("tab", { name: "Parse tree" }).click();
  await expect(picture(page, /^Parse tree/)).toBeVisible();
  await regex(page).fill("a");
  await page.getByRole("tab", { name: "DFA", exact: true }).click();
  await expect(picture(page, /^Minimal DFA/)).toBeVisible();
});

test("a large automaton is summed up and can be downloaded", async ({ page }) => {
  await page.goto(link({ regex: "(a|b)*a(a|b){6}", operation: "full", tests: ["a"] }));
  await expect(page.getByText("Minimal DFA of JavaScript: 128 states")).toBeVisible();
  await expect(page.getByText("64 of the states are accepting.")).toBeVisible();
  await expect(page.locator(".stage")).toHaveCount(0);
  const [dot] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download DOT" }).click()]);
  expect(dot.suggestedFilename()).toBe("refract-dfa.dot");
  expect((await readFile(await dot.path(), "utf8")).match(/doublecircle/g)).toHaveLength(64);
  const [svg] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download SVG" }).click()]);
  const text = await readFile(await svg.path(), "utf8");
  expect(text.match(/<circle/g)).toHaveLength(128 + 64);
  expect(text).not.toMatch(/var\(|undefined|NaN/);
});

test("pan and zoom from the keyboard, and the page still scrolls", async ({ page }) => {
  await page.goto(link({}));
  const view = page.locator(".stage svg > g");
  await expect(view).toBeVisible();
  const start = await view.getAttribute("transform");
  const scale = async () => Number(/scale\(([\d.]+)\)/.exec((await view.getAttribute("transform"))!)![1]);
  await page.locator(".stage").focus();
  await page.keyboard.press("+");
  expect(await scale()).toBeCloseTo(1.25);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("-");
  expect(await scale()).toBeCloseTo(1);
  expect(await view.getAttribute("transform")).not.toBe(start);
  await page.keyboard.press("0");
  await expect(view).toHaveAttribute("transform", start!);
  await page.setViewportSize({ width: 900, height: 500 });
  await page.locator(".stage").hover();
  await page.mouse.wheel(0, 200);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0);
  expect(await scale()).toBeCloseTo(1);
});

test("without ELK the table still has all of it", async ({ page }) => {
  await page.route("**/elk-worker*", (r) => r.abort());
  await page.goto(link({ regex: "ab", operation: "full", tests: ["ab"] }));
  await expect(page.getByRole("alert")).toContainText("could not be laid out");
  await page.getByText("The same as text").click();
  await expect(page.getByRole("row")).toHaveCount(3);
  await expect(page.getByRole("row").last()).toContainText("1b2 (accepting)");
});

test("accessible, on a phone too, with nothing from elsewhere", async ({ page }) => {
  const origins = new Set<string>();
  page.on("request", (r) => { if (r.url().startsWith("http")) origins.add(new URL(r.url()).origin); });
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const mode of ["dfa", "tree", "nfa", "product"] as const) {
    await page.goto("about:blank");
    await page.goto(link({ lens: lens({ mode }) }));
    await expect(page.locator(".stage")).toBeVisible();
    await page.getByText("The same as text").click();
    expect((await new AxeBuilder({ page: page as never }).analyze()).violations, mode).toEqual([]);
  }
  await page.setViewportSize({ width: 375, height: 700 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  const small = await page.locator("main button, main select, main textarea, main summary").evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0 && r.height < 44).length);
  expect(small).toBe(0);
  expect(origins).toEqual(new Set([new URL(page.url()).origin]));
});

test("the first load stays within the budget of 200 KB of script", async ({ page }) => {
  let bytes = 0;
  const cdp = await page.context().newCDPSession(page);
  const scripts = new Set<string>();
  await cdp.send("Network.enable");
  cdp.on("Network.responseReceived", (e) => { if (e.type === "Script") scripts.add(e.requestId); });
  cdp.on("Network.loadingFinished", (e) => { if (scripts.has(e.requestId)) bytes += e.encodedDataLength; });
  await page.goto("./lens");
  await expect(page.locator(".stage")).toBeVisible();
  expect(bytes).toBeGreaterThan(0);
  expect(bytes).toBeLessThan(200_000);
});
