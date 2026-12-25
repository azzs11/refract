import type { StoryObj } from "@storybook/sveltekit";
import Bench from "$lib/components/Bench.svelte";
import type { BenchState } from "$lib/state/schema";
import type { BenchStore } from "$lib/state/store.svelte";
import { store } from "./fixtures";

export default { title: "Prism and beams/Bench", component: Bench };
type Story = StoryObj<typeof Bench>;

/** The real analysis runs. A loader makes the store, because a story's args are copied. */
const bench = (change: Partial<BenchState> = {}): Story => ({
  loaders: [() => ({ store: store(change) })],
  render: (_, { loaded }) => ({ Component: Bench, props: { store: loaded.store as BenchStore } }),
});

export const TheDefaultExample: Story = bench();
export const WaitingForARegex: Story = bench({ regex: "" });
/** Without Python, whose engine would still be on its way when the picture is taken. */
export const Rejected: Story = bench({ regex: "a(b", flavour: "js", engines: ["js", "go", "java"] });
