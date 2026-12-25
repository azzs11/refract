import type { StoryObj } from "@storybook/sveltekit";
import AttackStringCard from "$lib/components/AttackStringCard.svelte";

export default { title: "Stress/AttackStringCard", component: AttackStringCard };
type Story = StoryObj<typeof AttackStringCard>;

export const OnePump: Story = { args: { attack: { prefix: "", pumps: ["00"], suffix: "!" }, repeats: 14, found: "V8 (Node, Chrome)" } };
export const PrefixAndSpaces: Story = { args: { attack: { prefix: "x", pumps: [" "], suffix: "\n!" }, repeats: 4096, found: "Python re" } };
export const TwoPumps: Story = { args: { attack: { prefix: "", pumps: ["a", "b"], suffix: "" }, repeats: 1, found: "Python re" } };
