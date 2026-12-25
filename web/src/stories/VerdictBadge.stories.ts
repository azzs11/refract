import type { StoryObj } from "@storybook/sveltekit";
import VerdictBadge from "$lib/components/VerdictBadge.svelte";

export default { title: "Prism and beams/VerdictBadge", component: VerdictBadge };
type Story = StoryObj<typeof VerdictBadge>;

export const Waiting: Story = { args: { state: "idle" } };
export const Checking: Story = { args: { state: "pending" } };
export const Same: Story = { args: { state: "same" } };
export const Differs: Story = { args: { state: "differs" } };
export const Failed: Story = { args: { state: "error" } };
export const Slow: Story = { args: { state: "slow" } };
export const NotConfirmed: Story = { args: { state: "not-confirmed" } };
