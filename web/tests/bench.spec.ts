// Web refraction benchmark (plan §10: median < 50 ms, p95 < 500 ms for one regex in the
// browser): the WebAssembly time of a whole analysis on the Bench, as the page reports it.
// Runs only with BENCH=1; writes bench/results/web.json.
import { expect, test } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";
import { encodeHash } from "../src/lib/state/hash";
import { DEFAULT_STATE, normalize } from "../src/lib/state/schema";

const corpus = JSON.parse(readFileSync("../bench/web/corpus.json", "utf8")) as { patterns: string[] };

test("latency of an analysis in WebAssembly", async ({ page, browser }) => {
  test.skip(!process.env.BENCH, "set BENCH=1 to measure");
  test.setTimeout(600_000);
  const rows: { pattern: string; ms: number }[] = [];
  for (const p of corpus.patterns) {
    // A hash-only change does not reload the app: start from a blank page every time.
    await page.goto("about:blank");
    await page.goto(`./#${encodeHash(normalize({ ...DEFAULT_STATE, regex: p, operation: "full" }))}`);
    await expect(page.locator("textarea.editor").first()).toHaveValue(p);
    const text = await page.locator(".timing").textContent({ timeout: 30_000 });
    rows.push({ pattern: p, ms: Number(/(\d+) ms/.exec(text ?? "")![1]) });
  }
  const ms = rows.map((r) => r.ms).sort((a, b) => a - b);
  const q = (x: number) => ms[Math.min(ms.length - 1, Math.floor(x * ms.length))]!;
  const out = {
    browser: `${browser.browserType().name()} ${browser.version()}`,
    patterns: rows.length,
    median_ms: q(0.5),
    p95_ms: q(0.95),
    max_ms: ms[ms.length - 1],
    rows,
  };
  writeFileSync("../bench/results/web.json", JSON.stringify(out, null, 1) + "\n");
  console.log(`median ${out.median_ms} ms, p95 ${out.p95_ms} ms over ${out.patterns} patterns`);
});
