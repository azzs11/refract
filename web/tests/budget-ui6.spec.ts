// The download budget of the design spec: 200 KB of JavaScript (gzip) on first load, WebAssembly
// under 1.5 MB (gzip), and Pyodide only when it is needed. And the
// page must not move under the reader while the fonts load.
import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

const PAGES = ["", "lens", "stress", "learn", "learn/dollar", "engines", "about"];

for (const path of PAGES) {
  test(`/${path}: first load`, async ({ page }) => {
    const urls = new Set<string>();
    page.on("request", (r) => urls.add(new URL(r.url()).pathname));
    await page.goto(`./${path}`, { waitUntil: "networkidle" });
    // The sizes are those of the built files: a browser does not hand out what a worker loaded.
    const loaded = [...urls].filter((u) => /\.(js|mjs|wasm)$/.test(u)).map((url) => ({ url, size: gzipSync(readFileSync(`dist${url}`)).length }));
    const total = (end: RegExp) => loaded.filter((x) => end.test(x.url)).reduce((sum, x) => sum + x.size, 0);
    // ELK, which lays out the Lens's pictures, is fetched by that page for its first picture.
    const script = loaded.filter((x) => /\.m?js$/.test(x.url) && !/elk/.test(x.url)).reduce((sum, x) => sum + x.size, 0);
    console.log(`/${path}: ${Math.round(script / 1000)} KB of JavaScript, ${Math.round(total(/\.wasm$/) / 1000)} KB of WebAssembly`);
    expect(script).toBeGreaterThan(0);
    expect(script).toBeLessThan(200_000);
    expect(total(/\.wasm$/)).toBeLessThan(1_500_000);
    expect(loaded.filter((x) => x.url.includes("pyodide"))).toEqual([]);
  });
}

for (const path of PAGES) {
  test(`/${path}: does not wait for the recorded answers`, async ({ request }) => {
    const html = await (await request.get(`./${path}`)).text();
    const scripts = [...new Set(html.match(/_app\/immutable\/[\w./-]+\.js/g))];
    expect(scripts.length).toBeGreaterThan(5);
    // What an answer of Python looks like, and the computer of the curves.
    expect(scripts.filter((url) => /re\.fullmatch\(|, in Docker/.test(readFileSync(`dist/${url}`, "utf8")))).toEqual([]);
  });
}

for (const path of PAGES) {
  test(`/${path}: nothing jumps when the fonts arrive late`, async ({ page }) => {
    await page.setViewportSize({ width: 412, height: 823 });
    await page.route(/\.woff2$/, async (route) => {
      await new Promise((r) => setTimeout(r, 500));
      await route.continue();
    });
    await page.addInitScript(() => {
      const w = window as unknown as { shift: number };
      w.shift = 0;
      new PerformanceObserver((list) => {
        for (const e of list.getEntries() as (PerformanceEntry & { value: number })[]) w.shift += e.value;
      }).observe({ type: "layout-shift", buffered: true });
    });
    await page.goto(`./${path}`, { waitUntil: "networkidle" });
    await page.evaluate(async () => {
      await document.fonts.ready;
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    });
    const shift = await page.evaluate(() => (window as unknown as { shift: number }).shift);
    console.log(`/${path}: layout shift ${shift.toFixed(3)}`);
    expect(shift).toBeLessThan(0.05);
  });
}
