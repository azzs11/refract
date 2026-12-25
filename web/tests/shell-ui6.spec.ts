// UI6 acceptance: the command palette, the shortcut sheet, and a page that is used before its
// script has arrived.
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const palette = (page: Page) => page.getByRole("dialog", { name: "Commands" });
const sheet = (page: Page) => page.getByRole("dialog", { name: "Keyboard shortcuts" });
const summary = (page: Page) => page.locator("p.summary");
const settled = (page: Page) => expect(page.locator(".timing")).toBeVisible();

async function axe(page: Page) {
  const r = await new AxeBuilder({ page: page as never }).analyze();
  expect(r.violations.map((v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target).join(", ")})`)).toEqual([]);
}

test("the palette opens with its keys, finds an example, and shows it on the Bench", async ({ page }) => {
  await page.goto("./about");
  await expect(page.getByRole("button", { name: "Commands" })).toBeEnabled();
  await page.waitForLoadState("networkidle");
  await page.keyboard.press("ControlOrMeta+k");
  await expect(palette(page).getByRole("combobox")).toBeFocused();
  await page.keyboard.type("carriage");
  await page.keyboard.press("Enter");
  await expect(palette(page)).toBeHidden();
  await expect(page).toHaveURL(/\/#s=1\./);
  await expect(page.locator("#regex")).not.toHaveValue("^\\d+$");
});

test("a command of the Bench runs, and one that moves the focus keeps it", async ({ page }) => {
  await page.goto("./");
  await settled(page);
  await page.getByRole("button", { name: "Commands" }).click();
  await page.keyboard.type("operation full");
  await expect(palette(page).getByRole("option")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("radio", { name: "Full match" })).toBeChecked();
  await page.keyboard.press("ControlOrMeta+k");
  await expect(palette(page).getByRole("combobox")).toBeFocused();
  await page.keyboard.type("edit the regex");
  await page.keyboard.press("Enter");
  await expect(page.locator("#regex")).toBeFocused();
});

test("an example from the palette replaces the regex on the Bench, and Back returns to it", async ({ page }) => {
  await page.goto("./");
  await settled(page);
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("option").filter({ hasNotText: "$" }).and(page.locator("[data-value^='case:']")).first().click();
  await expect(page.locator("#regex")).not.toHaveValue("^\\d+$");
  await page.goBack();
  await expect(page.locator("#regex")).toHaveValue("^\\d+$");
});

test("Esc closes the palette and gives the focus back", async ({ page }) => {
  await page.goto("./");
  await settled(page);
  const button = page.getByRole("button", { name: "Commands" });
  await button.click();
  await page.keyboard.type("zzzz");
  await expect(palette(page)).toContainText("No command has these words.");
  await page.keyboard.press("Escape");
  await expect(palette(page)).toBeHidden();
  await expect(button).toBeFocused();
});

test("what is typed while the palette is still being downloaded is not lost", async ({ page }) => {
  await page.goto("./");
  await settled(page);
  await page.route("**/*.js", async (route) => {
    await new Promise((r) => setTimeout(r, 400));
    await route.continue();
  });
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("w3 lens");
  await expect(palette(page).getByRole("combobox")).toHaveValue("w3 lens");
  await expect(page.locator("li.lane")).toHaveCount(6);
  await expect(page.getByRole("dialog", { name: "Witness" })).toBeHidden();
});

test("every key on the sheet does what it says, and none works behind a dialog", async ({ page }) => {
  await page.goto("./");
  await settled(page);
  await page.keyboard.press("?");
  await expect(sheet(page)).toBeVisible();
  for (const row of ["Edit the regex", "Show or hide Java", "Show the witness", "Open in the Lens", "Close what is open"]) await expect(sheet(page)).toContainText(row);
  await page.keyboard.press("3");
  await page.keyboard.press("Escape");
  await expect(sheet(page)).toBeHidden();
  await expect(page.locator("li.lane")).toHaveCount(6);
  await page.keyboard.press("3");
  await expect(page.locator("li.lane")).toHaveCount(5);
});

test("the sheet has the keys of the page it is opened on", async ({ page }) => {
  await page.goto("./lens");
  await expect(page.locator("svg .node").first()).toBeVisible();
  await page.keyboard.press("?");
  await expect(sheet(page)).toContainText("Move the picture");
  await expect(sheet(page)).not.toContainText("Show the witness");
});

test("a letter typed into a field is text, not a command", async ({ page }) => {
  await page.goto("./");
  await settled(page);
  await page.locator("#regex").fill("");
  await page.locator("#regex").pressSequentially("w?l3");
  await expect(page.locator("#regex")).toHaveValue("w?l3");
  await expect(sheet(page)).toBeHidden();
  await expect(page.locator("li.lane")).toHaveCount(6);
});

for (const width of [1440, 390, 320]) {
  test(`the dialogs at ${width} px: layout and accessibility`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("./");
    await settled(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), "no horizontal scroll").toBe(false);
    await page.getByRole("button", { name: "Commands" }).click();
    await expect(palette(page)).toBeVisible();
    await page.screenshot({ path: `test-results/ui6-palette-${width}.png` });
    await axe(page);
    await page.keyboard.press("Escape");
    await expect(palette(page)).toBeHidden();
    await page.keyboard.press("?");
    await expect(sheet(page)).toBeVisible();
    await page.screenshot({ path: `test-results/ui6-sheet-${width}.png` });
    await axe(page);
  });
}

test("what is chosen and typed before the script arrives counts", async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  await page.route("**/*.js", async (route) => {
    await held;
    await route.continue();
  });
  await page.goto("./", { waitUntil: "commit" });
  await page.getByText("Full match", { exact: true }).click();
  await page.locator("#regex").fill("a+");
  release();
  await settled(page);
  await expect(page.locator("#regex")).toHaveValue("a+");
  await expect(page.getByRole("radio", { name: "Full match" })).toBeChecked();
  await expect(page).toHaveURL(/#s=1\./);
  await expect(summary(page)).not.toContainText("Python, Java and PCRE2 match; JavaScript, Go and Rust do not.");
});
