import type { StoryObj } from "@storybook/sveltekit";
import Prism from "$lib/components/Prism.svelte";
import { SHIPPED } from "$lib/engines";

export default { title: "Prism and beams/Prism", component: Prism };
type Story = StoryObj<typeof Prism>;

export const FourEngines: Story = { args: { engines: SHIPPED, centres: [40, 120, 200, 280], height: 320 } };
export const OneEngine: Story = { args: { engines: SHIPPED.slice(0, 1), centres: [40], height: 80 } };
export const NoEngine: Story = { args: { engines: [], centres: [], height: 80 } };
