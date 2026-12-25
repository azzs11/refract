import type { StoryObj } from "@storybook/sveltekit";
import Prism from "$lib/components/Prism.svelte";
import { SHIPPED } from "$lib/engines";

export default { title: "Prism and beams/Prism", component: Prism };
type Story = StoryObj<typeof Prism>;

export const EveryEngine: Story = { args: { engines: SHIPPED, centres: SHIPPED.map((_, i) => 40 + 80 * i), height: 80 * SHIPPED.length } };
export const OneEngine: Story = { args: { engines: SHIPPED.slice(0, 1), centres: [40], height: 80 } };
export const NoEngine: Story = { args: { engines: [], centres: [], height: 80 } };
