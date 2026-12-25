import type { StoryObj } from "@storybook/sveltekit";
import StateNode from "$lib/components/StateNode.svelte";
import SvgFrame from "./SvgFrame.svelte";

export default { title: "Automata/StateNode", component: StateNode, decorators: [() => SvgFrame] };
type Story = StoryObj<typeof StateNode>;

export const State: Story = { args: { node: { label: "3", shape: "state", accepting: false }, box: { x: 20, y: 10, width: 36, height: 36 }, on: false } };
export const Accepting: Story = { args: { node: { label: "3", shape: "state", accepting: true }, box: { x: 20, y: 10, width: 36, height: 36 }, on: false } };
export const Current: Story = { args: { node: { label: "3", shape: "state", accepting: true }, box: { x: 20, y: 10, width: 36, height: 36 }, on: true } };
export const TreeNode: Story = { args: { node: { label: "a or b", shape: "box", accepting: false }, box: { x: 20, y: 10, width: 80, height: 36 }, on: false } };
export const TreeNodePointedAt: Story = { args: { node: { label: "a or b", shape: "box", accepting: false }, box: { x: 20, y: 10, width: 80, height: 36 }, on: true } };
