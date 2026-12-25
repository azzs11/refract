import type { StoryObj } from "@storybook/sveltekit";
import EngineChip from "$lib/components/EngineChip.svelte";
import { engine } from "$lib/engines";

export default { title: "Input/EngineChip", component: EngineChip };
type Story = StoryObj<typeof EngineChip>;

export const Model: Story = { args: { engine: engine("python") } };
export const Ran: Story = { args: { engine: engine("go"), version: "Go 1.27.4" } };
export const Baseline: Story = { args: { engine: engine("js"), version: "This browser", baseline: true } };
