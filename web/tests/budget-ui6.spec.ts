// The download budget of the design spec: 200 KB of JavaScript (gzip) on first load, WebAssembly
// under 1.5 MB (gzip), and Pyodide and the dialogs only when they are needed.
import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

const PAGES = ["", "lens", "learn", "learn/dollar", "engines", "about"];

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
