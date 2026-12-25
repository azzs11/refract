import "@fontsource-variable/inter";
import "@fontsource-variable/newsreader";
import "@fontsource-variable/jetbrains-mono";
import "../src/lib/styles/tokens.css";
import type { Preview } from "@storybook/sveltekit";
import Frame from "../src/stories/Frame.svelte";

export default {
  // The engine patterns, which the layout has once for every page.
  decorators: [() => Frame as never],
  parameters: { layout: "fullscreen", controls: { disable: true }, actions: { disable: true } },
} satisfies Preview;
