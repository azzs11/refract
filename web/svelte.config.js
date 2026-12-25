import adapter from "@sveltejs/adapter-static";
import { mdsvex } from "mdsvex";
import { vitePreprocess } from "@sveltejs/vite-plugin-svelte";

/** @type {import('@sveltejs/kit').Config} */
export default {
  extensions: [".svelte", ".mdx"],
  // The tours (src/lib/tours/*.mdx). Quotes and code stay as they are written.
  preprocess: [vitePreprocess(), mdsvex({ extensions: [".mdx"], smartypants: false, highlight: false })],
  kit: {
    // Static files in dist/ (deployed to GitHub Pages by .github/workflows/release.yml).
    adapter: adapter({ pages: "dist", assets: "dist", strict: true }),
    // Relative asset paths: the site works under any base path (e.g. /refract/ on Pages).
    paths: { relative: true },
    // The styles of a page are part of it, so that no request stands before the first paint.
    inlineStyleThreshold: 32 * 1024,
  },
};
