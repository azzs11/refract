import type { StoryObj } from "@storybook/sveltekit";
import SealBadge from "$lib/components/SealBadge.svelte";

export default { title: "Stress/SealBadge", component: SealBadge };
type Story = StoryObj<typeof SealBadge>;

export const Proved: Story = {};
