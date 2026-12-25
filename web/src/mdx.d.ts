// A tour file, compiled by mdsvex (svelte.config.js).
declare module "*.mdx" {
  import type { Component } from "svelte";
  import type { TourFile } from "$lib/tours";
  export const metadata: TourFile;
  const Text: Component;
  export default Text;
}
