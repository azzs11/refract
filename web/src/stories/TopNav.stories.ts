import type { StoryObj } from "@storybook/sveltekit";
import TopNav from "$lib/components/TopNav.svelte";
import { nothing } from "./fixtures";

export default { title: "Shell/TopNav", component: TopNav };
type Story = StoryObj<typeof TopNav>;

export const Bench: Story = { args: { onpalette: nothing }, parameters: { sveltekit_experimental: { state: { page: { route: { id: "/" } } } } } };
export const InATour: Story = { args: { onpalette: nothing }, parameters: { sveltekit_experimental: { state: { page: { route: { id: "/learn/[tour]" } } } } } };
