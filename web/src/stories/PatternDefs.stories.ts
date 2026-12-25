import type { StoryObj } from "@storybook/sveltekit";
import PatternDefs from "$lib/components/PatternDefs.svelte";
import SwatchFrame from "./SwatchFrame.svelte";

export default { title: "Prism and beams/PatternDefs", component: PatternDefs, decorators: [() => SwatchFrame] };
type Story = StoryObj<typeof PatternDefs>;

export const Definitions: Story = { args: {} };
