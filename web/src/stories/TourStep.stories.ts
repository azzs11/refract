import type { StoryObj } from "@storybook/sveltekit";
import TourStep from "$lib/components/TourStep.svelte";
import StepFrame from "./StepFrame.svelte";
import { html } from "./fixtures";

export default { title: "Learn/TourStep", component: TourStep, decorators: [() => StepFrame] };
type Story = StoryObj<typeof TourStep>;

export const Shown: Story = { args: { children: html("<p>In Python, the dollar sign also matches before a final newline.</p>") } };
