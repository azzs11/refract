import type { StoryObj } from "@storybook/sveltekit";
import WitnessDrawer from "$lib/components/WitnessDrawer.svelte";
import { html } from "./fixtures";

export default { title: "Evidence/WitnessDrawer", component: WitnessDrawer };
type Story = StoryObj<typeof WitnessDrawer>;

export const Open: Story = { args: { open: true, children: html("<p>The witness</p>") } };
export const Closed: Story = { args: { open: false, children: html("<p>The witness</p>") } };
