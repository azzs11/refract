import type { StoryObj } from "@storybook/sveltekit";
import AppShell from "$lib/components/AppShell.svelte";
import { html } from "./fixtures";

export default { title: "Shell/AppShell", component: AppShell };
type Story = StoryObj<typeof AppShell>;

export const WithAPage: Story = { args: { children: html("<p>The page</p>") } };
