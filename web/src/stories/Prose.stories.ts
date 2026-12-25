import type { StoryObj } from "@storybook/sveltekit";
import Prose from "$lib/components/Prose.svelte";

export default { title: "Learn/Prose", component: Prose };
type Story = StoryObj<typeof Prose>;

export const Plain: Story = { args: { text: "A line of text." } };
export const Marks: Story = { args: { text: "In **Python**, `$` also matches *before* a final newline." } };
