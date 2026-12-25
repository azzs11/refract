import type { StoryObj } from "@storybook/sveltekit";
import ErrorBoundary from "$lib/components/ErrorBoundary.svelte";
import { createRawSnippet } from "svelte";
import { html } from "./fixtures";

export default { title: "Shell/ErrorBoundary", component: ErrorBoundary };
type Story = StoryObj<typeof ErrorBoundary>;

export const Working: Story = { args: { children: html("<p>The page</p>") } };
export const Failed: Story = { args: { children: createRawSnippet(() => ({ render: () => { throw new Error("the worker stopped"); } })) } };
