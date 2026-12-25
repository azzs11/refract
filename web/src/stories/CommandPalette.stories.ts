import type { StoryObj } from "@storybook/sveltekit";
import CommandPalette from "$lib/components/CommandPalette.svelte";
import { registry } from "$lib/shell/commands.svelte";
import { nothing } from "./fixtures";

export default { title: "Shell/CommandPalette", component: CommandPalette };
type Story = StoryObj<typeof CommandPalette>;

const loaders = [
  () => {
    registry.clear();
    registry.add(() => ({
      commands: [
        { id: "regex", group: "Bench", label: "Edit the regex", key: "/", run: nothing },
        { id: "witness", group: "Bench", label: "Show the witness", key: "w", run: nothing },
        { id: "page:/lens", group: "Go to", label: "Lens", run: nothing },
      ],
      hints: [{ keys: ["Esc"], label: "Close what is open" }],
    }));
  },
];

export const Open: Story = { args: { open: true }, loaders };
export const Found: Story = { args: { open: true, typed: "witness" }, loaders };
export const NothingFound: Story = { args: { open: true, typed: "zzz" }, loaders };
