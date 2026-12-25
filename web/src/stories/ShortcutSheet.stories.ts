import type { StoryObj } from "@storybook/sveltekit";
import ShortcutSheet from "$lib/components/ShortcutSheet.svelte";
import { registry } from "$lib/shell/commands.svelte";
import { nothing } from "./fixtures";

export default { title: "Shell/ShortcutSheet", component: ShortcutSheet };
type Story = StoryObj<typeof ShortcutSheet>;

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
