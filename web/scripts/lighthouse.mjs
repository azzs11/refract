// Lighthouse on every page, as a phone, against the budget of the design spec. Run after
// `npm run build`: node scripts/lighthouse.mjs [--runs 3] [--write]
// The median run counts. --write records it in bench/results/lighthouse.json.
import { chromium } from "@playwright/test";
import { writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { fileURLToPath } from "node:url";
import lighthouse from "lighthouse";
import { withPreview } from "./preview.mjs";

const BUDGET = { performance: 95, accessibility: 95 };
const PAGES = { bench: "", lens: "lens", stress: "stress", learn: "learn/", tour: "learn/dollar/", engines: "engines", about: "about" };
const METRICS = ["first-contentful-paint", "largest-contentful-paint", "total-blocking-time", "cumulative-layout-shift", "speed-index"];
const PORT = 4174;
const DEBUG_PORT = 9333;

const at = process.argv.indexOf("--runs");
const runs = at > 0 ? Number(process.argv[at + 1]) : 3;
const pages = {};
let failed = false;
let version = "";

async function measure(url) {
  for (const [name, path] of Object.entries(PAGES)) {
    const results = [];
    for (let i = 0; i < runs; i++) {
      const { lhr } = await lighthouse(url + path, { port: DEBUG_PORT, logLevel: "error", onlyCategories: ["performance", "accessibility", "best-practices", "seo"] });
      if (lhr.runtimeError) throw new Error(`${name}: ${lhr.runtimeError.message}`);
      results.push(lhr);
    }
    version = results[0].lighthouseVersion;
    const median = results.sort((a, b) => a.categories.performance.score - b.categories.performance.score)[Math.floor(runs / 2)];
    const scores = Object.fromEntries(Object.entries(median.categories).map(([id, c]) => [id, Math.round(c.score * 100)]));
    const metrics = Object.fromEntries(METRICS.map((id) => [id, median.audits[id].displayValue]));
    pages[name] = { scores, metrics };
    const low = Object.entries(BUDGET).filter(([id, least]) => scores[id] < least);
    failed ||= low.length > 0;
    console.log(`${low.length > 0 ? "LOW " : "ok  "}${name.padEnd(8)} ${Object.values(scores).join("/")}  ${Object.values(metrics).join("  ")}`);
  }
}

await withPreview(PORT, async (url) => {
  const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? "chrome", args: [`--remote-debugging-port=${DEBUG_PORT}`] });
  try {
    await measure(url);
  } finally {
    await browser.close();
  }
});
if (process.argv.includes("--write")) {
  const out = { tool: `lighthouse ${version}`, url: "vite preview of web/dist (npm run build)", form_factor: "mobile", machine: cpus()[0].model, runs, pages };
  writeFileSync(fileURLToPath(new URL("../../bench/results/lighthouse.json", import.meta.url)), `${JSON.stringify(out, null, 1)}\n`);
}
if (failed) {
  console.error(`Below the budget: ${Object.entries(BUDGET).map(([id, least]) => `${id} ${least}`).join(", ")}`);
  process.exitCode = 1;
}
