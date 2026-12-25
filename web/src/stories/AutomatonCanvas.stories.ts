import type { StoryObj } from "@storybook/sveltekit";
import AutomatonCanvas from "$lib/components/AutomatonCanvas.svelte";
import { DFA, GRAPH, TREE, place } from "./fixtures";

export default { title: "Automata/AutomatonCanvas", component: AutomatonCanvas };
type Story = StoryObj<typeof AutomatonCanvas>;

export const Automaton: Story = { args: { picture: DFA, steps: [], step: 0, label: "Minimal DFA" }, loaders: [place(DFA)], render: (args, { loaded }) => ({ Component: AutomatonCanvas, props: { ...args, ...loaded } }) };
export const FollowingAString: Story = { args: { picture: DFA, steps: GRAPH.steps, step: 3, label: "Minimal DFA, after abc" }, loaders: [place(DFA)], render: (args, { loaded }) => ({ Component: AutomatonCanvas, props: { ...args, ...loaded } }) };
export const ParseTree: Story = { args: { picture: TREE, steps: [], step: 0, label: "Parse tree", lit: 2 }, loaders: [place(TREE)], render: (args, { loaded }) => ({ Component: AutomatonCanvas, props: { ...args, ...loaded } }) };
