import type { StoryObj } from "@storybook/sveltekit";
import ModeTabs from "$lib/components/ModeTabs.svelte";
import PanelFrame from "./PanelFrame.svelte";
import { nothing } from "./fixtures";

export default { title: "Automata/ModeTabs", component: ModeTabs, decorators: [() => PanelFrame] };
type Story = StoryObj<typeof ModeTabs>;

export const ParseTree: Story = { args: { mode: "tree", panel: "picture", onchange: nothing } };
export const Nfa: Story = { args: { mode: "nfa", panel: "picture", onchange: nothing } };
export const Dfa: Story = { args: { mode: "dfa", panel: "picture", onchange: nothing } };
export const Product: Story = { args: { mode: "product", panel: "picture", onchange: nothing } };
