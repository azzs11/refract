import type { StoryObj } from "@storybook/sveltekit";
import InvisibleText from "$lib/components/InvisibleText.svelte";

export default { title: "Evidence/InvisibleText", component: InvisibleText };
type Story = StoryObj<typeof InvisibleText>;

export const Plain: Story = { args: { text: "abc 123" } };
export const Newlines: Story = { args: { text: "a\nb\r\n" } };
export const Spaces: Story = { args: { text: "a\tb\u00a0c\u200bd" } };
export const Separators: Story = { args: { text: "a\u2028b\u2029c\u0085d\ufeffe" } };
export const Controls: Story = { args: { text: "a\u0000b\u001bc\u007f" } };
