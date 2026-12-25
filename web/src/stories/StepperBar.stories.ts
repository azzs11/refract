import type { StoryObj } from "@storybook/sveltekit";
import StepperBar from "$lib/components/StepperBar.svelte";

export default { title: "Automata/StepperBar", component: StepperBar };
type Story = StoryObj<typeof StepperBar>;

export const Start: Story = { args: { chars: ["a", "b", "\n"], step: 0 } };
export const Middle: Story = { args: { chars: ["a", "b", "\n"], step: 2 } };
export const End: Story = { args: { chars: ["a", "b", "\n"], step: 3 } };
export const NoCharacters: Story = { args: { chars: [], step: 0 } };
